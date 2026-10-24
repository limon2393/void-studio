'use strict';
// HTTP API shared by the local server (server.js) and the Vercel function (api/index.js).
const fs = require('fs');
const path = require('path');
const db = require('./db');
const api = require('./api');
const auth = require('./auth');
const backup = require('./backup');
const storage = require('./storage');
const seed = require('./seed');
const { HttpError } = require('./util');

const CLOUD = db.CLOUD;
const L = api.lists;

let ready = null;
function init() {
  if (!ready) ready = (async () => { await db.init(); await seed.seedIfEmpty(); })().catch((e) => { ready = null; throw e; });
  return ready;
}

// ---------------- helpers ----------------
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}
function json(res, status, obj, headers = {}) {
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', ...headers });
}
function redirect(res, url) { send(res, 302, '', { Location: url }); }
function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'File is too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const b = await readBody(req, 5 * 1024 * 1024);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
}
// Local: stream a large upload straight to a temporary file.
function receiveToFile(req, limit = 500 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const tmp = path.join(db.TMP_DIR, `up-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const out = fs.createWriteStream(tmp);
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.destroy(); out.destroy(); fs.unlink(tmp, () => {}); reject(new HttpError(413, 'File is larger than 500 MB')); }
    });
    req.pipe(out);
    out.on('finish', () => resolve({ tmp, size }));
    out.on('error', reject);
    req.on('error', reject);
  });
}
function attachment(name) {
  return `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
const xlsxHeaders = (name) => ({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': attachment(name) });
const stamp = () => api.today();
const cloudOnly = () => { if (!storage.CLOUD_FILES) throw new HttpError(404, 'Not available in the local version'); };
const localOnly = () => { if (storage.CLOUD_FILES) throw new HttpError(404, 'Not available in the cloud version'); };

// ---------------- routing ----------------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+\*?)/g, (_, k) => { const star = k.endsWith('*'); keys.push(k.replace('*', '')); return star ? '(.+)' : '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, public: !!opts.public, noDb: !!opts.noDb });
};

// session
route('GET', '/api/session', (req, res) => json(res, 200, { required: auth.ENABLED, authed: auth.isAuthed(req), cloud: CLOUD }), { public: true, noDb: true });
route('POST', '/api/login', async (req, res) => {
  const b = await readJson(req);
  const cookie = await auth.login(req, b.password);
  json(res, 200, { ok: true }, { 'Set-Cookie': cookie });
}, { public: true, noDb: true });
route('POST', '/api/logout', (req, res) => json(res, 200, { ok: true }, { 'Set-Cookie': auth.logoutCookie(req) }), { public: true, noDb: true });

// clients
route('GET', '/api/clients', async (req, res, p, q) => json(res, 200, await api.clients.list(q)));
route('GET', '/api/clients/:id', async (req, res, p) => json(res, 200, await api.clients.get(+p.id)));
route('POST', '/api/clients', async (req, res) => json(res, 201, await api.clients.create(await readJson(req))));
route('PUT', '/api/clients/:id', async (req, res, p) => json(res, 200, await api.clients.update(+p.id, await readJson(req))));
route('DELETE', '/api/clients/:id', async (req, res, p) => json(res, 200, await api.clients.remove(+p.id)));

// projects
route('GET', '/api/projects', async (req, res, p, q) => json(res, 200, await api.projects.list(q)));
route('GET', '/api/projects/:id', async (req, res, p) => json(res, 200, await api.projects.get(+p.id)));
route('POST', '/api/projects', async (req, res) => json(res, 201, await api.projects.create(await readJson(req))));
route('PUT', '/api/projects/:id', async (req, res, p) => json(res, 200, await api.projects.update(+p.id, await readJson(req))));
route('PUT', '/api/projects/:id/stage', async (req, res, p) => json(res, 200, await api.projects.setStage(+p.id, await readJson(req))));
route('PUT', '/api/projects/:id/boq', async (req, res, p) => json(res, 200, await api.projects.saveBoq(+p.id, await readJson(req))));
route('DELETE', '/api/projects/:id', async (req, res, p) => json(res, 200, await api.projects.remove(+p.id)));

// payments / expenses
for (const [name, mod] of [['payments', api.payments], ['expenses', api.expenses]]) {
  route('GET', `/api/${name}`, async (req, res, p, q) => json(res, 200, await mod.list(q)));
  route('POST', `/api/${name}`, async (req, res) => json(res, 201, await mod.create(await readJson(req))));
  route('PUT', `/api/${name}/:id`, async (req, res, p) => json(res, 200, await mod.update(+p.id, await readJson(req))));
  route('DELETE', `/api/${name}/:id`, async (req, res, p) => json(res, 200, await mod.remove(+p.id)));
}
route('GET', '/api/payments/:id/receipt', async (req, res, p) => json(res, 200, await api.slips.receipt(+p.id)));
route('GET', '/api/expenses/:id/voucher', async (req, res, p, q) => json(res, 200, await api.slips.voucher(+p.id, q.only === '1')));
route('POST', '/api/expenses-batch', async (req, res) => json(res, 201, await api.expenses.createBatch(await readJson(req))));

// Product List / Purchase List (kind = product | purchase) and Vendors
const listName = (k) => (L.KINDS[k] ? L.KINDS[k].label.replace(' ', '-') : 'List');
route('GET', '/api/catalog', async (req, res, p, q) => json(res, 200, { items: await L.catalog.list(q), categories: await L.catalog.categories(q.kind) }));
route('POST', '/api/catalog', async (req, res) => json(res, 201, await L.catalog.create(await readJson(req))));
route('PUT', '/api/catalog/:id', async (req, res, p) => json(res, 200, await L.catalog.update(+p.id, await readJson(req))));
route('DELETE', '/api/catalog/:id', async (req, res, p) => json(res, 200, await L.catalog.remove(+p.id)));
route('POST', '/api/catalog-clear', async (req, res, p, q) => { await backup.create('before-clear'); json(res, 200, await L.catalog.clear(q.kind)); });
route('POST', '/api/catalog-import', async (req, res, p, q) => json(res, 200, await L.importCatalog(q.kind, await readBody(req, 20 * 1024 * 1024))));
route('GET', '/api/catalog-template', (req, res, p, q) => send(res, 200, L.catalogTemplate(q.kind), xlsxHeaders(`VOID-${listName(q.kind)}-template.xlsx`)));
route('GET', '/api/catalog-export', async (req, res, p, q) => send(res, 200, await L.catalogExport(q.kind), xlsxHeaders(`VOID-${listName(q.kind)}_${stamp()}.xlsx`)));
route('POST', '/api/lists-sample', async (req, res, p, q) => json(res, 200, await L.loadSample(q.kind)));
route('GET', '/api/vendors', async (req, res, p, q) => json(res, 200, await L.vendors.list(q)));
route('POST', '/api/vendors', async (req, res) => json(res, 201, await L.vendors.create(await readJson(req))));
route('PUT', '/api/vendors/:id', async (req, res, p) => json(res, 200, await L.vendors.update(+p.id, await readJson(req))));
route('DELETE', '/api/vendors/:id', async (req, res, p) => json(res, 200, await L.vendors.remove(+p.id)));
route('POST', '/api/vendors-import', async (req, res) => json(res, 200, await L.importVendors(await readBody(req, 20 * 1024 * 1024))));
route('GET', '/api/vendors-template', (req, res) => send(res, 200, L.vendorTemplate(), xlsxHeaders('VOID-Vendors-template.xlsx')));
route('GET', '/api/vendors-export', async (req, res) => send(res, 200, await L.vendorExport(), xlsxHeaders(`VOID-Vendors_${stamp()}.xlsx`)));

// quotations & invoices
route('GET', '/api/docs', async (req, res, p, q) => json(res, 200, await api.docs.list(q)));
route('GET', '/api/docs/:id', async (req, res, p) => json(res, 200, await api.docs.get(+p.id)));
route('POST', '/api/docs', async (req, res) => json(res, 201, await api.docs.create(await readJson(req))));
route('PUT', '/api/docs/:id', async (req, res, p) => json(res, 200, await api.docs.update(+p.id, await readJson(req))));
route('DELETE', '/api/docs/:id', async (req, res, p) => json(res, 200, await api.docs.remove(+p.id)));

// ---------------- files ----------------
// Local: the browser sends the file to this server.
route('POST', '/api/projects/:id/files', async (req, res, p, q) => {
  localOnly();
  const { tmp, size } = await receiveToFile(req);
  if (!size) { fs.unlinkSync(tmp); throw new HttpError(400, 'Empty file'); }
  const stored = storage.randomName(q.name || 'file');
  fs.renameSync(tmp, storage.localPath(stored));
  json(res, 201, await api.files.register(+p.id, { stored, name: q.name, size, category: q.category, notes: q.notes }));
});
// Cloud: the browser uploads straight to private Blob storage, then registers the file here.
route('POST', '/api/blob-upload', async (req, res) => {
  cloudOnly();
  const body = await readJson(req);
  if (storage.MODE === 'fake') throw new HttpError(400, 'Use /api/_fakeblob-put in test mode');
  const { handleUploadPresigned } = require('@vercel/blob/client');
  const out = await handleUploadPresigned({
    body,
    request: { headers: req.headers },
    webhookPublicKey: process.env.BLOB_WEBHOOK_PUBLIC_KEY || 'not-used', // no upload-completed callback is used
    getSignedToken: async (pathname) => {
      if (!auth.isAuthed(req)) throw new HttpError(401, 'Please sign in');
      if (!/^(files|restore)\/[^/]+$/.test(pathname)) throw new HttpError(400, 'Invalid upload path');
      const token = await storage.sdk().issueSignedToken({
        pathname, operations: ['put'], maximumSizeInBytes: 1024 * 1024 * 1024, validUntil: Date.now() + 60 * 60 * 1000,
      });
      return { token, urlOptions: { addRandomSuffix: true, allowOverwrite: false, validUntil: Date.now() + 30 * 60 * 1000 } };
    },
  });
  json(res, 200, out);
});
const checkUploaded = async (pathname, prefix) => {
  if (typeof pathname !== 'string' || !pathname.startsWith(prefix + '/') || pathname.includes('..')) throw new HttpError(400, 'Invalid file reference');
  try { return await storage.size(pathname); } catch (_) { throw new HttpError(400, 'The uploaded file was not found in storage'); }
};
route('POST', '/api/projects/:id/files-register', async (req, res, p) => {
  cloudOnly();
  const b = await readJson(req);
  const size = await checkUploaded(b.pathname, 'files');
  json(res, 201, await api.files.register(+p.id, { stored: b.pathname, name: b.name, size, category: b.category, notes: b.notes, mime: b.contentType }));
});
// Test-only stand-in for Blob uploads (VOID_FAKE_BLOB_DIR).
route('POST', '/api/_fakeblob-put', async (req, res, p, q) => {
  if (storage.MODE !== 'fake') throw new HttpError(404, 'Not found');
  const buf = await readBody(req, 600 * 1024 * 1024);
  const prefix = /^(files|restore)$/.test(q.prefix) ? q.prefix : 'files';
  const pathname = await storage.saveBuffer(prefix, q.name || 'file', buf);
  json(res, 200, { pathname, url: pathname, contentType: storage.mimeOf(q.name || '') });
});
route('GET', '/api/_fakeblob/:path*', (req, res, p, q) => {
  const r = storage.fakeServe(decodeURIComponent(p.path), q);
  if (!r || r.status !== 200) return send(res, r ? r.status : 404, 'Not found');
  send(res, 200, fs.readFileSync(r.path), { 'Content-Type': r.mime });
}, { public: true, noDb: true });

route('GET', '/api/files/:id', async (req, res, p, q) => {
  const f = await api.files.get(+p.id);
  if (storage.CLOUD_FILES) return redirect(res, await storage.signedUrl(f.stored_name));
  const fp = storage.localPath(f.stored_name);
  if (!fs.existsSync(fp)) throw new HttpError(404, 'The file is missing from the uploads folder');
  res.writeHead(200, {
    'Content-Type': f.mime, 'Content-Length': fs.statSync(fp).size, 'Cache-Control': 'no-store',
    'Content-Disposition': q.download ? attachment(f.original_name) : `inline; filename*=UTF-8''${encodeURIComponent(f.original_name)}`,
    'X-Content-Type-Options': 'nosniff',
    ...(f.mime === 'image/svg+xml' ? { 'Content-Security-Policy': "script-src 'none'" } : {}),
  });
  fs.createReadStream(fp).pipe(res);
});
route('PUT', '/api/files/:id', async (req, res, p) => json(res, 200, await api.files.update(+p.id, await readJson(req))));
route('DELETE', '/api/files/:id', async (req, res, p) => json(res, 200, await api.files.remove(+p.id)));

// ---------------- dashboard & settings ----------------
route('GET', '/api/dashboard', async (req, res) => json(res, 200, await api.dashboard()));
route('GET', '/api/meta', async (req, res) => json(res, 200, {
  stages: db.STAGES, statuses: db.STATUSES, fileCategories: api.FILE_CATEGORIES, paymentTypes: api.PAYMENT_TYPES, vendorTypes: db.VENDOR_TYPES,
  dataDir: CLOUD ? '' : db.DATA_DIR, dbVars: CLOUD ? { url: db.DB_ENV.url, token: db.DB_ENV.token } : null, sampleData: (await db.getSettings()).sample_data === '1', today: api.today(),
  cloud: CLOUD, cloudFiles: storage.CLOUD_FILES, uploadMode: storage.MODE, login: auth.ENABLED,
}));
route('GET', '/api/settings', async (req, res) => json(res, 200, await db.getSettings()));
route('PUT', '/api/settings', async (req, res) => json(res, 200, await api.saveSettings(await readJson(req))));
// Company images kept in settings: the logo (shown on screen and on every document) and the
// signature & seal (printed above the "For <company>" line). Same upload flow for both.
const IMG_EXT = ['.png', '.jpg', '.jpeg', '.svg', '.webp'];
const IMG_TYPE = { '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png' };
async function setImage(key, stored) {
  const old = (await db.getSettings())[key];
  await db.setSetting(key, stored);
  if (old && old !== stored) await storage.removeMany([old]);
  return db.getSettings();
}
for (const [key, label] of [['logo', 'Logo'], ['signature', 'Signature']]) {
  route('POST', `/api/settings/${key}`, async (req, res, p, q) => {
    localOnly();
    const buf = await readBody(req, 5 * 1024 * 1024);
    const ext = (path.extname(q.name || '').toLowerCase() || '.png');
    if (!IMG_EXT.includes(ext)) throw new HttpError(400, `${label} must be PNG, JPG, SVG or WEBP`);
    json(res, 200, await setImage(key, await storage.saveBuffer('files', `${key}${ext}`, buf)));
  });
  route('POST', `/api/settings/${key}-register`, async (req, res) => {
    cloudOnly();
    const b = await readJson(req);
    if (!IMG_EXT.includes(path.extname(b.pathname || '').toLowerCase())) throw new HttpError(400, `${label} must be PNG, JPG, SVG or WEBP`);
    const size = await checkUploaded(b.pathname, 'files');
    if (size > 5 * 1024 * 1024) { await storage.removeMany([b.pathname]); throw new HttpError(400, `${label} must be smaller than 5 MB`); }
    json(res, 200, await setImage(key, b.pathname));
  });
  route('DELETE', `/api/settings/${key}`, async (req, res) => json(res, 200, await setImage(key, '')));
  // The logo is public (the sign-in page shows it); the signature is only served to signed-in users.
  route('GET', `/api/${key}`, async (req, res) => {
    const name = (await db.getSettings())[key];
    const none = () => (key === 'logo' ? redirect(res, '/img/void-mark.svg') : send(res, 404, 'No signature uploaded'));
    if (!name) return none();
    if (storage.CLOUD_FILES) return redirect(res, await storage.signedUrl(name));
    const fp = storage.localPath(name);
    if (!fs.existsSync(fp)) return none();
    send(res, 200, fs.readFileSync(fp), { 'Content-Type': IMG_TYPE[path.extname(fp).toLowerCase()] || 'image/png' });
  }, { public: key === 'logo' });
}

// ---------------- export / import ----------------
route('GET', '/api/export/xlsx', async (req, res) => send(res, 200, await api.exportXlsx(), xlsxHeaders(`VOID-Studio-data_${stamp()}.xlsx`)));
route('GET', '/api/export/csv/:table', async (req, res, p) => send(res, 200, await api.exportCsv(p.table), {
  'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': attachment(`VOID-${p.table}_${stamp()}.csv`),
}));
route('POST', '/api/import/csv/:table', async (req, res, p) => json(res, 200, await api.importCsv(p.table, (await readBody(req, 20 * 1024 * 1024)).toString('utf8'))));

// ---------------- backups ----------------
route('GET', '/api/backups', async (req, res) => json(res, 200, { backups: await backup.list(), folder: CLOUD ? 'Private cloud storage (backups/)' : db.BACKUP_DIR, cloud: CLOUD }));
route('POST', '/api/backups', async (req, res) => json(res, 201, { name: await backup.create('manual') }));
route('GET', '/api/backups/:name', async (req, res, p) => {
  const name = decodeURIComponent(p.name);
  if (CLOUD) return redirect(res, await backup.downloadUrl(name));
  send(res, 200, fs.readFileSync(backup.localPathOf(name)), { 'Content-Type': 'application/zip', 'Content-Disposition': attachment(path.basename(name)) });
});
route('POST', '/api/backups/:name/restore', async (req, res, p) => json(res, 200, await backup.restoreFromName(decodeURIComponent(p.name))));
route('POST', '/api/restore-upload', async (req, res) => { localOnly(); json(res, 200, await backup.restoreFromBuffer(await readBody(req, 2 * 1024 * 1024 * 1024))); });
// Cloud: the backup .zip was uploaded to restore/ in Blob first (it can be larger than a request may carry).
route('POST', '/api/restore-blob', async (req, res) => {
  cloudOnly();
  const b = await readJson(req);
  await checkUploaded(b.pathname, 'restore');
  try { json(res, 200, await backup.restoreFromBuffer(await storage.readBuffer(b.pathname))); } finally { await storage.removeMany([b.pathname]); }
});
// Vercel Cron calls this once a day (see vercel.json). Protected by CRON_SECRET.
route('GET', '/api/cron/backup', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) throw new HttpError(401, 'Unauthorized');
  json(res, 200, { name: await backup.create('auto') });
}, { public: true });
route('POST', '/api/erase-all', async (req, res) => {
  const b = await readJson(req);
  if (b.confirm !== 'ERASE') throw new HttpError(400, 'Type ERASE to confirm');
  const safety = await backup.create('before-erase');
  json(res, 200, { ...(await api.eraseAll({ lists: !!b.lists })), safetyBackup: safety });
});
route('POST', '/api/load-sample', async (req, res) => {
  const n = (await db.one('SELECT COUNT(*) AS n FROM clients')).n;
  if (n) throw new HttpError(400, 'Sample data can only be loaded into an empty database.');
  await seed.seed();
  json(res, 200, { ok: true });
});

// Self-check: proves the database, file storage and uploads work (Settings → Run system check).
route('GET', '/api/health', async (req, res) => {
  const checks = [];
  const step = async (name, fn) => {
    const t = Date.now();
    try { const detail = await fn(); checks.push({ name, ok: true, ms: Date.now() - t, detail: detail || '' }); } catch (e) { checks.push({ name, ok: false, ms: Date.now() - t, detail: e.message }); }
  };
  await step('Database read', async () => `${(await db.one('SELECT COUNT(*) AS n FROM projects')).n} projects`);
  await step('Database transaction', async () => {
    const v = String(Date.now());
    await db.tx(async () => { await db.setSetting('health_check', v); if ((await db.getSettings()).health_check !== v) throw new Error('Value not visible inside the transaction'); });
    if ((await db.getSettings()).health_check !== v) throw new Error('Value was not saved');
    return 'write → read OK';
  });
  await step('File storage (save, read, delete)', async () => {
    if (!storage.CLOUD_FILES) return 'Local folder: ' + db.UPLOAD_DIR;
    const name = await storage.saveBuffer('files', 'health-check.txt', Buffer.from('ok ' + Date.now()), 'text/plain');
    const back = (await storage.readBuffer(name)).toString();
    await storage.removeMany([name]);
    if (!back.startsWith('ok ')) throw new Error('Read back the wrong content');
    return storage.MODE === 'blob' ? 'Private Vercel Blob' : 'Test storage';
  });
  if (storage.MODE === 'blob') {
    await step('Signed download links', async () => { await storage.signedUrl('files/health-check.txt'); return 'OK'; });
    await step('Upload permission', async () => { await storage.sdk().issueSignedToken({ pathname: 'files/health-check.txt', operations: ['put'], validUntil: Date.now() + 60000 }); return 'OK'; });
  }
  await step('Login protection', async () => { if (CLOUD && !auth.ENABLED) throw new Error('APP_PASSWORD is not set'); return auth.ENABLED ? 'On' : 'Off (local only)'; });
  if (CLOUD) await step('Daily backup schedule', async () => { if (!process.env.CRON_SECRET) throw new Error('CRON_SECRET is not set — automatic backups will not run'); return 'CRON_SECRET set'; });
  json(res, 200, { ok: checks.every((c) => c.ok), mode: CLOUD ? 'cloud' : 'local', checks });
});

// ---------------- the request handler ----------------
async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const q = Object.fromEntries(url.searchParams);
    const pathname = url.pathname;
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();

    // Writes must come from this app's own pages.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin) {
        let ok = false;
        try { const o = new URL(origin); ok = o.host === host || (!CLOUD && /^(localhost|127\.0\.0\.1)$/.test(o.hostname)); } catch (_) { /* bad origin */ }
        if (!ok) return json(res, 403, { error: 'Forbidden' });
      }
    }
    for (const r of routes) {
      if (r.method !== req.method) continue;
      const m = r.re.exec(pathname);
      if (!m) continue;
      if (!r.public && !auth.isAuthed(req)) return json(res, 401, { error: 'Please sign in', login: true });
      if ((CLOUD || db.ON_VERCEL) && !auth.ENABLED && !r.public) return json(res, 503, { error: 'Set the APP_PASSWORD environment variable in Vercel before using the app.' });
      if (!r.noDb) {
        try { await init(); } catch (e) {
          if (e.missingDb) {
            const rel = db.DB_ENV.related.length ? ` Database-related variables found: ${db.DB_ENV.related.join(', ')}.` : ' No database variables were found at all.';
            throw new HttpError(503, 'The cloud database is not connected yet. In Vercel open Settings → Environment Variables and check that TURSO_DATABASE_URL (the libsql:// address) and TURSO_AUTH_TOKEN exist for Production, then redeploy.' + rel);
          }
          console.error('Database connection failed:', e);
          throw new HttpError(503, CLOUD ? 'Cannot reach the cloud database. Check TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel → Settings → Environment Variables. (' + (e.cause && e.cause.code || e.code || e.message) + ')' : 'Cannot open the database: ' + e.message);
        }
      }
      const params = {};
      r.keys.forEach((k, i) => { params[k] = m[i + 1]; });
      await r.handler(req, res, params, q);
      return;
    }
    return json(res, 404, { error: 'Not found' });
  } catch (e) {
    if (/No blob credentials/i.test(e.message || '')) e = Object.assign(new Error('Cloud file storage is not connected. In Vercel open Storage → create a Blob store (Private) → connect it to this project, then redeploy.'), { status: 503 });
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    if (!res.headersSent) json(res, status, { error: status >= 500 && status !== 503 ? 'Something went wrong: ' + e.message : e.message });
    else res.end();
  }
}

module.exports = { handle, init };
