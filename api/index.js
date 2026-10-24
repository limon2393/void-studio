'use strict';
// Vercel entry point: every /api/* request is handled by the shared router (see vercel.json).
// Static pages (public/) are served directly by Vercel.
// If the app cannot even start (e.g. a setting is badly wrong), reply with a readable message instead of a crash page.
let handle = null;
let startError = null;
try {
  handle = require('../lib/router').handle;
} catch (e) {
  startError = e;
  console.error('VOID Studio could not start:', e);
}

module.exports = (req, res) => {
  if (startError) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'The app could not start on Vercel: ' + startError.message }));
    return;
  }
  return handle(req, res);
};
