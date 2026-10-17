'use strict';
// VOID Studio Manager — local server.
// Runs on this computer only (127.0.0.1). Open http://localhost:4870 in a browser.
// (The cloud version runs the same code through api/index.js on Vercel.)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`\nVOID Studio needs Node.js 22.13 or newer (you have ${process.versions.node}).`);
  console.error('Download the LTS version from https://nodejs.org and run this again.\n');
  process.exit(1);
}
// Hide the "SQLite is experimental" notice from the console.
const origEmit = process.emitWarning;
process.emitWarning = function (w, ...a) {
  if (String(w && w.message ? w.message : w).includes('SQLite')) return;
  return origEmit.call(process, w, ...a);
};

const db = require('./lib/db');
const router = require('./lib/router');
const backup = require('./lib/backup');

const PUBLIC = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 4870;
const NO_OPEN = process.argv.includes('--no-open');
const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  // Only accept requests addressed to this computer (blocks DNS-rebinding tricks).
  const host = (req.headers.host || '').split(':')[0];
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host) && !process.env.VOID_ALLOW_LAN) { res.writeHead(403); return res.end('Forbidden'); }
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (pathname.startsWith('/api/')) return router.handle(req, res);
  const rel = pathname === '/' ? '/index.html' : pathname;
  const fp = path.normalize(path.join(PUBLIC, rel));
  if (!fp.startsWith(PUBLIC) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': STATIC_TYPES[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(fp).pipe(res);
});

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? `open "${url}"` : process.platform === 'win32' ? `start "" "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function listen(port, attempts = 0) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && attempts < 10) {
      // Maybe VOID Studio is already running — just open it.
      http.get({ host: '127.0.0.1', port, path: '/api/session', timeout: 1500 }, (r) => {
        if (r.statusCode === 200 && port === PORT) {
          console.log(`VOID Studio is already running at http://localhost:${port}`);
          if (!NO_OPEN) openBrowser(`http://localhost:${port}`);
          process.exit(0);
        } else listen(port + 1, attempts + 1);
      }).on('error', () => listen(port + 1, attempts + 1));
    } else { console.error(e); process.exit(1); }
  });
  server.listen(port, process.env.VOID_ALLOW_LAN ? '0.0.0.0' : '127.0.0.1', () => {
    const url = `http://localhost:${port}`;
    console.log('\n  ┌──────────────────────────────────────────────┐');
    console.log('  │  VOID INTERIOR STUDIO — Studio Manager        │');
    console.log(`  │  Running at ${url.padEnd(33)}│`);
    console.log('  │  Keep this window open while you work.        │');
    console.log('  │  Close it (or press Ctrl+C) to stop.          │');
    console.log('  └──────────────────────────────────────────────┘');
    console.log(`  Data folder: ${db.DATA_DIR}\n`);
    if (!NO_OPEN) openBrowser(url);
  });
}

router.init().then(() => {
  backup.startAuto();
  listen(PORT);
}).catch((e) => { console.error('Could not open the database:', e); process.exit(1); });

function shutdown() {
  try { db.driver.close && db.driver.close(); } catch (_) { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);
