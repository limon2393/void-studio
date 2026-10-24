'use strict';
// Password login for the cloud version (and optionally for a local install shared on a network).
// Set APP_PASSWORD to turn it on. Sessions are signed cookies, so nothing extra is stored.
const crypto = require('crypto');

const PASSWORD = process.env.APP_PASSWORD || '';
const ENABLED = !!PASSWORD;
const COOKIE = 'void_session';
const MAX_AGE = 30 * 24 * 60 * 60; // 30 days
// Changing APP_PASSWORD (or SESSION_SECRET) signs everyone out.
const KEY = crypto.createHash('sha256').update(`void-session|${PASSWORD}|${process.env.SESSION_SECRET || ''}`).digest();

const sign = (v) => crypto.createHmac('sha256', KEY).update(v).digest('base64url');
function makeToken() {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const body = `${exp}.${crypto.randomBytes(9).toString('base64url')}`;
  return `${body}.${sign(body)}`;
}
function validToken(t) {
  if (!t) return false;
  const i = t.lastIndexOf('.');
  if (i < 0) return false;
  const body = t.slice(0, i); const mac = t.slice(i + 1);
  const good = sign(body);
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return false;
  return Number(body.split('.')[0]) > Date.now() / 1000;
}
function readCookie(req, name) {
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return '';
}
const isHttps = (req) => (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';

function isAuthed(req) { return !ENABLED || validToken(readCookie(req, COOKIE)); }

function sessionCookie(req, token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`;
}

// Slow down password guessing: after 5 wrong tries, wait 10 minutes (per IP, per server instance).
const attempts = new Map();
function clientIp(req) { return (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(); }

async function login(req, password) {
  if (!ENABLED) throw Object.assign(new Error('No password has been set up yet. In Vercel add APP_PASSWORD under Settings → Environment Variables, then redeploy.'), { status: 503 });
  const ip = clientIp(req);
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) throw Object.assign(new Error('Too many wrong passwords. Try again in 10 minutes.'), { status: 429 });
  const given = crypto.createHash('sha256').update(String(password || '')).digest();
  const real = crypto.createHash('sha256').update(PASSWORD).digest();
  if (!ENABLED || !crypto.timingSafeEqual(given, real)) {
    a.n += 1;
    if (a.n >= 5) { a.until = Date.now() + 10 * 60 * 1000; a.n = 0; }
    attempts.set(ip, a);
    await new Promise((r) => setTimeout(r, 600));
    throw Object.assign(new Error('Wrong password'), { status: 401 });
  }
  attempts.delete(ip);
  return sessionCookie(req, makeToken(), MAX_AGE);
}
function logoutCookie(req) { return sessionCookie(req, '', 0); }

module.exports = { ENABLED, isAuthed, login, logoutCookie };
