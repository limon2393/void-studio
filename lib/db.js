'use strict';
// Database layer with one async interface and two drivers:
//  • local — SQLite file via Node's built-in node:sqlite (no installs needed)
//  • cloud — Turso (libSQL) when TURSO_DATABASE_URL is set (used on Vercel)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const schema = require('./schema');

// Turso connection details. The usual names are TURSO_DATABASE_URL and TURSO_AUTH_TOKEN, but the
// Vercel Marketplace integration may add a prefix (e.g. STORAGE_TURSO_DATABASE_URL), so look for those too.
const env = process.env;
const ON_VERCEL = !!env.VERCEL;
const isDbUrl = (u) => typeof u === 'string' && /^(libsql|wss?|file):/i.test(u.trim());
function findTurso() {
  for (const k of ['TURSO_DATABASE_URL', 'TURSO_URL', 'LIBSQL_URL', 'LIBSQL_DATABASE_URL', 'DATABASE_URL']) {
    if (isDbUrl(env[k])) return { urlKey: k, prefix: k.replace(/(TURSO_DATABASE_URL|TURSO_URL|LIBSQL_URL|LIBSQL_DATABASE_URL|DATABASE_URL)$/, '') };
  }
  // any variable whose value is a libsql:// address, e.g. VOID_TURSO_DATABASE_URL
  const k = Object.keys(env).find((n) => /(URL|URI)$/i.test(n) && isDbUrl(env[n]));
  if (k) return { urlKey: k, prefix: k.replace(/(TURSO_DATABASE_URL|DATABASE_URL|TURSO_URL|LIBSQL_URL|URL|URI)$/i, '') };
  return null;
}
const found = findTurso();
const TURSO_URL = found ? env[found.urlKey].trim() : '';
const tokenKey = found && [`${found.prefix}TURSO_AUTH_TOKEN`, `${found.prefix}AUTH_TOKEN`, `${found.prefix}TURSO_TOKEN`, `${found.prefix}DATABASE_AUTH_TOKEN`, 'TURSO_AUTH_TOKEN', 'TURSO_TOKEN', 'LIBSQL_AUTH_TOKEN', 'DATABASE_AUTH_TOKEN']
  .find((k) => env[k]) || Object.keys(env).find((k) => /TURSO.*TOKEN|LIBSQL.*TOKEN/i.test(k) && env[k]);
const TURSO_TOKEN = tokenKey ? env[tokenKey].trim() : '';
const CLOUD = !!TURSO_URL;
// Running on Vercel without a database: don't crash — explain what is missing instead (see router).
const MISSING_DB = ON_VERCEL && !CLOUD;
const DB_ENV = { url: found ? found.urlKey : '', token: tokenKey || '', related: Object.keys(env).filter((k) => /TURSO|LIBSQL|DATABASE/i.test(k)).sort() };
const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.VOID_DATA_DIR || (CLOUD || ON_VERCEL ? path.join(os.tmpdir(), 'void-studio') : path.join(ROOT, 'data'));
const DB_FILE = path.join(DATA_DIR, 'void-studio.db');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const TMP_DIR = path.join(DATA_DIR, 'tmp');
for (const d of [DATA_DIR, UPLOAD_DIR, BACKUP_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true });

const STAGES = ['Planning & Design', '3D Visualization', 'Construction & Execution', 'Completed'];
const STATUSES = ['Active', 'On Hold', 'Completed', 'Cancelled'];
const VENDOR_TYPES = ['Supplier', 'Labour', 'Contractor', 'Transport', 'Service', 'Other'];

const txStore = new AsyncLocalStorage();

// ---------------- local driver (node:sqlite) ----------------
function localDriver() {
  const { DatabaseSync } = require('node:sqlite');
  let d = null;
  let active = null; // promise of the running transaction (other queries wait for it)
  const open = () => {
    d = new DatabaseSync(DB_FILE);
    d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    schema.applySync(d);
  };
  const exec = async (sql, args) => {
    if (!txStore.getStore()) while (active) await active;
    if (!d) open();
    const st = d.prepare(sql);
    if (/^\s*(select|pragma|with)\b/i.test(sql) && !/^\s*pragma\s+\w+\s*=/i.test(sql)) return { rows: st.all(...args) };
    const r = st.run(...args);
    return { rows: [], changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  };
  return {
    kind: 'local',
    async init() { if (!d) open(); },
    exec,
    async tx(fn) {
      while (active) await active;
      if (!d) open();
      let done;
      active = new Promise((r) => { done = r; });
      d.exec('BEGIN');
      try {
        const out = await txStore.run({ local: true }, fn);
        d.exec('COMMIT');
        return out;
      } catch (e) {
        try { d.exec('ROLLBACK'); } catch (_) { /* ignore */ }
        throw e;
      } finally { active = null; done(); }
    },
    sync() { if (!d) open(); return d; },
    close() { if (d) { try { d.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch (_) { /* */ } d.close(); d = null; } },
    reopen() { this.close(); open(); },
  };
}

// ---------------- cloud driver (Turso / libSQL) ----------------
function cloudDriver() {
  const url = TURSO_URL;
  const { createClient } = url.startsWith('file:') ? require('@libsql/client') : require('@libsql/client/web');
  const client = createClient({ url, authToken: TURSO_TOKEN || undefined });
  const toRes = (rs) => ({
    rows: rs.rows.map((row) => { const o = {}; rs.columns.forEach((c, i) => { o[c] = typeof row[i] === 'bigint' ? Number(row[i]) : row[i]; }); return o; }),
    changes: rs.rowsAffected,
    lastInsertRowid: rs.lastInsertRowid == null ? undefined : Number(rs.lastInsertRowid),
  });
  const norm = (args) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a));
  let ready = null;
  return {
    kind: 'cloud',
    client,
    init() {
      if (!ready) {
        ready = (async () => {
          await client.batch(schema.SCHEMA, 'write');
          for (const [table, cols] of Object.entries(schema.ADDED_COLUMNS)) {
            const have = (await client.execute(`PRAGMA table_info(${table})`)).rows.map((r) => r.name);
            for (const [name, def] of cols) if (!have.includes(name)) await client.execute(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
          }
          await client.batch([...schema.AFTER_MIGRATION, ...Object.entries(schema.DEFAULT_SETTINGS).map(([k, v]) => ({ sql: 'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', args: [k, v] }))], 'write');
        })().catch((e) => { ready = null; throw e; });
      }
      return ready;
    },
    async exec(sql, args) {
      const store = txStore.getStore();
      const target = store && store.tx ? store.tx : client;
      return toRes(await target.execute({ sql, args: norm(args) }));
    },
    async tx(fn) {
      const t = await client.transaction('write');
      try {
        const out = await txStore.run({ tx: t }, fn);
        await t.commit();
        return out;
      } catch (e) {
        try { await t.rollback(); } catch (_) { /* ignore */ }
        throw e;
      } finally { t.close(); }
    },
    async batch(stmts) { return client.batch(stmts.map((s) => ({ sql: s.sql, args: norm(s.args || []) })), 'write'); },
  };
}

const driver = CLOUD ? cloudDriver() : localDriver();
if (MISSING_DB) driver.init = async () => { throw Object.assign(new Error('missing database'), { missingDb: true }); };

async function init() { await driver.init(); }
async function all(sql, ...p) { return (await driver.exec(sql, p)).rows; }
async function one(sql, ...p) { return (await driver.exec(sql, p)).rows[0]; }
async function run(sql, ...p) { return driver.exec(sql, p); }

// Nested calls join the outer transaction.
async function tx(fn) {
  if (txStore.getStore()) return fn();
  return driver.tx(fn);
}

// Many writes at once (one round trip on Turso); runs inside the current transaction if there is one.
async function batch(stmts) {
  if (!stmts.length) return;
  if (txStore.getStore() || !driver.batch) {
    const runAll = async () => { for (const s of stmts) await driver.exec(s.sql, s.args || []); };
    return txStore.getStore() ? runAll() : tx(runAll);
  }
  for (let i = 0; i < stmts.length; i += 400) await driver.batch(stmts.slice(i, i + 400));
}

async function getSettings() {
  const out = {};
  for (const r of await all('SELECT key, value FROM settings')) out[r.key] = r.value;
  return out;
}
async function setSetting(key, value) {
  await run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value == null ? '' : String(value));
}

// Next document number like VIS-Q-2026-001 / VIS-INV-2026-001 / VIS-P-2026-001
async function nextNumber(kind, dateStr) {
  const prefix = ((await getSettings()).doc_prefix || 'VIS').trim() || 'VIS';
  const year = (dateStr || new Date().toISOString()).slice(0, 4);
  const tag = { quotation: 'Q', invoice: 'INV', project: 'P' }[kind];
  const head = `${prefix}-${tag}-${year}-`;
  const rows = kind === 'project'
    ? await all('SELECT code AS n FROM projects WHERE code LIKE ?', head + '%')
    : await all('SELECT number AS n FROM docs WHERE number LIKE ?', head + '%');
  let max = 0;
  for (const r of rows) { const m = /(\d+)$/.exec(r.n || ''); if (m) max = Math.max(max, parseInt(m[1], 10)); }
  return head + String(max + 1).padStart(3, '0');
}

module.exports = {
  CLOUD, MISSING_DB, DB_ENV, ON_VERCEL, ROOT, DATA_DIR, DB_FILE, UPLOAD_DIR, BACKUP_DIR, TMP_DIR, STAGES, STATUSES, VENDOR_TYPES, TABLES: schema.TABLES,
  driver, init, all, one, run, tx, batch, getSettings, setSetting, nextNumber,
};
