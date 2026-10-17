'use strict';
// Backups and restore.
// A backup is one .zip with the database (void-studio.db) and, for local installs, every uploaded file.
// The same file restores on a Mac, a Windows PC or the cloud — this is how data moves between them.
//  • local: backups are kept in data/backups (automatic daily + every 6 hours while running)
//  • cloud: backups are kept in the private Blob store under backups/ (automatic daily via Vercel Cron)
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const db = require('./db');
const schema = require('./schema');
const storage = require('./storage');
const { zip, unzip } = require('./files');

const CLOUD = db.CLOUD;

function stamp() {
  const d = new Date(Date.now() + (CLOUD ? 360 : -new Date().getTimezoneOffset()) * 60000);
  return d.toISOString().slice(0, 23).replace('T', '_').replace(/:/g, '-').replace('.', '-');
}
const tmpFile = (tag) => path.join(db.TMP_DIR, `${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
const info = () => Buffer.from(JSON.stringify({ app: 'VOID Studio Manager', created: new Date().toISOString(), source: CLOUD ? 'cloud' : 'local', version: 2 }, null, 2));

// ---------- building a backup ----------
// Copy every table from the live database into a fresh SQLite file.
async function snapshotDb() {
  if (!CLOUD) {
    const tmp = tmpFile('snap');
    db.driver.sync().exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const buf = fs.readFileSync(tmp); fs.unlinkSync(tmp);
    return buf;
  }
  const tmp = tmpFile('snap');
  const out = new DatabaseSync(tmp);
  try {
    schema.applySync(out);
    out.exec('DELETE FROM settings');
    for (const table of db.TABLES) {
      const rows = await db.all(`SELECT * FROM ${table}`);
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      const st = out.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      out.exec('BEGIN');
      for (const r of rows) st.run(...cols.map((c) => (r[c] === undefined ? null : r[c])));
      out.exec('COMMIT');
    }
  } finally { out.close(); }
  const buf = fs.readFileSync(tmp); fs.unlinkSync(tmp);
  return buf;
}

async function buildBackupZip() {
  const entries = [{ name: 'void-studio.db', data: await snapshotDb() }];
  if (!CLOUD) {
    for (const f of fs.readdirSync(db.UPLOAD_DIR)) {
      const fp = path.join(db.UPLOAD_DIR, f);
      if (fs.statSync(fp).isFile()) entries.push({ name: 'uploads/' + f, data: fs.readFileSync(fp) });
    }
  }
  entries.push({ name: 'backup-info.json', data: info() });
  return zip(entries);
}

async function create(label = 'auto') {
  const safe = String(label).replace(/[^a-z0-9-]/gi, '').slice(0, 20) || 'manual';
  const name = `void-backup_${stamp()}_${safe}.zip`;
  const buf = await buildBackupZip();
  if (CLOUD) await storage.saveAt(`backups/${name}`, buf, 'application/zip');
  else fs.writeFileSync(path.join(db.BACKUP_DIR, name), buf);
  await prune();
  return name;
}

async function list() {
  if (CLOUD) {
    return (await storage.list('backups'))
      .filter((b) => b.pathname.endsWith('.zip'))
      .map((b) => ({ name: path.basename(b.pathname), size: b.size, created: b.uploadedAt }))
      .sort((a, b) => b.name.localeCompare(a.name));
  }
  return fs.readdirSync(db.BACKUP_DIR)
    .filter((f) => f.endsWith('.zip'))
    .map((f) => { const st = fs.statSync(path.join(db.BACKUP_DIR, f)); return { name: f, size: st.size, created: st.mtime.toISOString() }; })
    .sort((a, b) => b.created.localeCompare(a.created));
}

async function prune() {
  const keep = Math.max(5, parseInt((await db.getSettings()).backup_keep, 10) || (CLOUD ? 14 : 30));
  // Only automatic backups are pruned; manual and safety backups are kept.
  const autos = (await list()).filter((b) => b.name.endsWith('_auto.zip'));
  const old = autos.slice(keep);
  if (!old.length) return;
  if (CLOUD) await storage.removeMany(old.map((b) => `backups/${b.name}`));
  else for (const b of old) fs.unlinkSync(path.join(db.BACKUP_DIR, b.name));
}

function checkName(name) {
  const base = path.basename(String(name));
  if (!/^[\w.-]+\.zip$/.test(base)) throw Object.assign(new Error('Invalid backup name'), { status: 400 });
  return base;
}
async function read(name) {
  const base = checkName(name);
  if (CLOUD) return storage.readBuffer(`backups/${base}`);
  const fp = path.join(db.BACKUP_DIR, base);
  if (!fs.existsSync(fp)) throw Object.assign(new Error('Backup not found'), { status: 404 });
  return fs.readFileSync(fp);
}
async function downloadUrl(name) { return storage.signedUrl(`backups/${checkName(name)}`); }
function localPathOf(name) { return path.join(db.BACKUP_DIR, checkName(name)); }

// ---------- restoring ----------
function openBackup(buf) {
  let dbBuf; let uploads = [];
  if (buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50) {
    const entries = unzip(buf);
    const dbEntry = entries.find((e) => e.name === 'void-studio.db' || e.name.endsWith('.db'));
    if (!dbEntry) throw Object.assign(new Error('The backup does not contain a database'), { status: 400 });
    dbBuf = dbEntry.data;
    uploads = entries.filter((e) => e.name.startsWith('uploads/') && path.basename(e.name));
  } else if (buf.slice(0, 15).toString('latin1') === 'SQLite format 3') {
    dbBuf = buf;
  } else {
    throw Object.assign(new Error('Unrecognised file. Choose a VOID Studio backup (.zip).'), { status: 400 });
  }
  const tmp = tmpFile('restore');
  fs.writeFileSync(tmp, dbBuf);
  const d = new DatabaseSync(tmp);
  try {
    const names = d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    for (const need of ['clients', 'projects', 'payments', 'settings']) {
      if (!names.includes(need)) throw Object.assign(new Error('This file is not a VOID Studio backup (missing ' + need + ' table)'), { status: 400 });
    }
    schema.applySync(d); // bring an older backup up to the current version
  } catch (e) { d.close(); fs.unlinkSync(tmp); throw e; }
  return { d, tmp, uploads };
}

async function restoreLocal(buf) {
  const { d, tmp, uploads } = openBackup(buf);
  d.close();
  const before = await create('before-restore');
  db.driver.close();
  for (const ext of ['', '-wal', '-shm']) { const f = db.DB_FILE + ext; if (fs.existsSync(f)) fs.unlinkSync(f); }
  fs.renameSync(tmp, db.DB_FILE);
  if (uploads.length || buf.readUInt32LE(0) === 0x04034b50) {
    for (const f of fs.readdirSync(db.UPLOAD_DIR)) fs.unlinkSync(path.join(db.UPLOAD_DIR, f));
    for (const u of uploads) fs.writeFileSync(path.join(db.UPLOAD_DIR, path.basename(u.name)), u.data);
  }
  db.driver.reopen();
  return { safetyBackup: before, files: uploads.length };
}

// Cloud: copy the backup's tables into Turso and its drawings into Blob.
async function restoreCloud(buf) {
  const { d, tmp, uploads } = openBackup(buf);
  try {
    const before = await create('before-restore');
    // Drawings/logo from a local backup → private Blob store (files/<name>)
    const moved = new Map();
    for (const u of uploads) {
      const base = path.basename(u.name);
      moved.set(base, await storage.saveAt(`files/${base}`, u.data, storage.mimeOf(base)));
    }
    const stmts = [];
    for (const table of [...db.TABLES].reverse()) stmts.push({ sql: `DELETE FROM ${table}`, args: [] });
    stmts.push({ sql: `DELETE FROM sqlite_sequence WHERE name IN (${db.TABLES.map(() => '?').join(',')})`, args: db.TABLES });
    for (const table of db.TABLES) {
      const rows = d.prepare(`SELECT * FROM ${table}`).all();
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      for (const r of rows) {
        if (table === 'files' && moved.has(path.basename(r.stored_name))) r.stored_name = moved.get(path.basename(r.stored_name));
        if (table === 'settings' && r.key === 'logo' && r.value && moved.has(path.basename(r.value))) r.value = moved.get(path.basename(r.value));
      }
      // multi-row inserts keep the number of round trips to the cloud database small
      const per = Math.max(1, Math.floor(400 / cols.length));
      for (let i = 0; i < rows.length; i += per) {
        const chunk = rows.slice(i, i + per);
        stmts.push({
          sql: `INSERT INTO ${table} (${cols.join(',')}) VALUES ${chunk.map(() => `(${cols.map(() => '?').join(',')})`).join(',')}`,
          args: chunk.flatMap((r) => cols.map((c) => (r[c] === undefined ? null : r[c]))),
        });
      }
    }
    await db.driver.batch(stmts); // one atomic batch
    return { safetyBackup: before, files: uploads.length };
  } finally { d.close(); try { fs.unlinkSync(tmp); } catch (_) { /* */ } }
}

async function restoreFromBuffer(buf) { return CLOUD ? restoreCloud(buf) : restoreLocal(buf); }
async function restoreFromName(name) { return restoreFromBuffer(await read(name)); }

// Local only: automatic backup at start-up (if none today) and every 6 hours while running.
function startAuto() {
  if (CLOUD) return;
  const run = () => create('auto').catch((e) => console.error('Auto-backup failed:', e.message));
  list().then((l) => {
    const todayStr = stamp().slice(0, 10);
    if (!l.some((b) => b.name.includes(`_${todayStr}_`))) run();
  });
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}

module.exports = { create, list, read, downloadUrl, localPathOf, restoreFromBuffer, restoreFromName, buildBackupZip, startAuto };
