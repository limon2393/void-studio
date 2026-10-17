'use strict';
// Where uploaded drawings, the logo and backups are kept.
//  • local — folders inside data/ on this computer
//  • blob  — a PRIVATE Vercel Blob store (cloud). Files are opened through short-lived signed links.
//  • fake  — a local folder that imitates Blob (VOID_FAKE_BLOB_DIR, used only for automated tests)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

const FAKE_DIR = process.env.VOID_FAKE_BLOB_DIR || '';
const MODE = FAKE_DIR ? 'fake' : db.CLOUD ? 'blob' : 'local';
const CLOUD_FILES = MODE !== 'local';

const MIME = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.dwg': 'application/acad', '.dxf': 'application/dxf', '.skp': 'application/octet-stream',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.zip': 'application/zip',
};
const mimeOf = (name) => MIME[path.extname(String(name)).toLowerCase()] || 'application/octet-stream';
const safeExt = (name) => path.extname(String(name)).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
const randomName = (name) => crypto.randomBytes(8).toString('hex') + safeExt(name);

// ---------------- Vercel Blob helpers ----------------
let blobSdk = null;
const sdk = () => (blobSdk || (blobSdk = require('@vercel/blob')));
let getToken = null; // cached signed token for downloads
async function readToken() {
  if (getToken && getToken.validUntil - Date.now() > 10 * 60 * 1000) return getToken;
  getToken = await sdk().issueSignedToken({ operations: ['get'], validUntil: Date.now() + 6 * 60 * 60 * 1000 });
  return getToken;
}
const streamToBuffer = async (stream) => Buffer.from(await new Response(stream).arrayBuffer());

// ---------------- fake Blob (tests) ----------------
const fakePath = (p) => {
  const full = path.normalize(path.join(FAKE_DIR, p));
  if (!full.startsWith(path.normalize(FAKE_DIR))) throw new Error('Bad path');
  return full;
};
const FAKE_KEY = crypto.randomBytes(16).toString('hex');
const fakeSig = (p, exp) => crypto.createHmac('sha256', FAKE_KEY).update(p + '|' + exp).digest('hex').slice(0, 32);

// ---------------- public interface ----------------
// Save bytes (server side). Returns the stored name to keep in the database.
async function saveBuffer(prefix, originalName, buf, contentType) {
  if (MODE === 'local') {
    const name = randomName(originalName);
    fs.writeFileSync(path.join(db.UPLOAD_DIR, name), buf);
    return name;
  }
  const pathname = `${prefix}/${randomName(originalName)}`;
  if (MODE === 'fake') {
    fs.mkdirSync(path.dirname(fakePath(pathname)), { recursive: true });
    fs.writeFileSync(fakePath(pathname), buf);
    return pathname;
  }
  const r = await sdk().put(pathname, new Blob([buf]), { access: 'private', contentType: contentType || mimeOf(originalName), allowOverwrite: true });
  return r.pathname;
}
// Save at an exact pathname (backups).
async function saveAt(pathname, buf, contentType) {
  if (MODE === 'local') throw new Error('saveAt is cloud only');
  if (MODE === 'fake') { fs.mkdirSync(path.dirname(fakePath(pathname)), { recursive: true }); fs.writeFileSync(fakePath(pathname), buf); return pathname; }
  const r = await sdk().put(pathname, new Blob([buf]), { access: 'private', contentType: contentType || 'application/octet-stream', allowOverwrite: true });
  return r.pathname;
}

async function readBuffer(stored) {
  if (MODE === 'local') return fs.readFileSync(localPath(stored));
  if (MODE === 'fake') return fs.readFileSync(fakePath(stored));
  const r = await sdk().get(stored, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) throw Object.assign(new Error('File not found in storage'), { status: 404 });
  return streamToBuffer(r.stream);
}

async function removeMany(storedNames) {
  const names = storedNames.filter(Boolean);
  if (!names.length) return;
  if (MODE === 'local') {
    for (const n of names) { const fp = localPath(n); if (fs.existsSync(fp)) fs.unlinkSync(fp); }
  } else if (MODE === 'fake') {
    for (const n of names) { try { fs.unlinkSync(fakePath(n)); } catch (_) { /* gone */ } }
  } else {
    try { await sdk().del(names); } catch (e) { console.error('Blob delete failed:', e.message); }
  }
}

// A short-lived link the browser can open (cloud). Local files are streamed by the server instead.
async function signedUrl(stored) {
  if (MODE === 'fake') {
    const exp = Date.now() + 15 * 60 * 1000;
    return `/api/_fakeblob/${stored.split('/').map(encodeURIComponent).join('/')}?exp=${exp}&sig=${fakeSig(stored, exp)}`;
  }
  const { presignedUrl } = await sdk().presignUrl(await readToken(), {
    operation: 'get', pathname: stored, access: 'private', validUntil: Date.now() + 15 * 60 * 1000,
  });
  return presignedUrl;
}
function fakeServe(pathname, q) {
  if (MODE !== 'fake') return null;
  if (!q.exp || Number(q.exp) < Date.now() || q.sig !== fakeSig(pathname, q.exp)) return { status: 403 };
  const fp = fakePath(pathname);
  if (!fs.existsSync(fp)) return { status: 404 };
  return { status: 200, path: fp, mime: mimeOf(pathname) };
}

async function list(prefix) {
  if (MODE === 'fake') {
    const dir = fakePath(prefix);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).map((f) => { const st = fs.statSync(path.join(dir, f)); return { pathname: `${prefix}/${f}`, size: st.size, uploadedAt: st.mtime.toISOString() }; });
  }
  const out = []; let cursor;
  do {
    const r = await sdk().list({ prefix: prefix + '/', cursor, limit: 1000 });
    out.push(...r.blobs.map((b) => ({ pathname: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt).toISOString() })));
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}

async function size(stored) {
  if (MODE === 'fake') return fs.statSync(fakePath(stored)).size;
  const h = await sdk().head(stored);
  return h.size;
}

function localPath(stored) { return path.join(db.UPLOAD_DIR, path.basename(String(stored))); }

module.exports = { MODE, CLOUD_FILES, mimeOf, randomName, saveBuffer, saveAt, readBuffer, removeMany, signedUrl, fakeServe, list, size, localPath, sdk, FAKE_DIR, fakePath };
