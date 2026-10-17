'use strict';
// Shared helpers for the API modules.
class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const bad = (m) => { throw new HttpError(400, m); };
const notFound = (m = 'Not found') => { throw new HttpError(404, m); };

const num = (v, d = 0) => {
  if (v === null || v === undefined || v === '') return d;
  const n = Number(String(v).replace(/[,৳\s]/g, '').replace(/^tk\.?/i, ''));
  return Number.isFinite(n) ? n : d;
};
const optNum = (v) => (v === null || v === undefined || v === '' ? null : num(v, null));
const str = (v, max = 5000) => (v === null || v === undefined ? '' : String(v).trim().slice(0, max));
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

module.exports = { HttpError, bad, notFound, num, optNum, str, round2 };
