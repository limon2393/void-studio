'use strict';
// Vercel entry point: every /api/* request is handled by the shared router (see vercel.json).
// Static pages (public/) are served directly by Vercel.
const router = require('../lib/router');

module.exports = (req, res) => router.handle(req, res);
