/* VOID Studio Manager — browser interface (no frameworks, works offline) */
'use strict';

// ======================================================================
// Helpers
// ======================================================================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl2br = (s) => esc(s).replace(/\n/g, '<br>');

const NUM = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const money = (n) => { n = Number(n) || 0; return (n < 0 ? '−৳ ' : '৳ ') + NUM.format(Math.abs(n)); };
const moneyShort = (n) => {
  n = Number(n) || 0; const a = Math.abs(n); const s = n < 0 ? '−' : '';
  if (a >= 1e7) return `${s}৳ ${(a / 1e7).toFixed(a >= 1e8 ? 1 : 2).replace(/\.?0+$/, '')} Cr`;
  if (a >= 1e5) return `${s}৳ ${(a / 1e5).toFixed(2).replace(/\.?0+$/, '')} Lac`;
  return money(n);
};
const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/[,৳\s]/g, '')); return Number.isFinite(n) ? n : 0; };
const fmtNum = (n) => NUM.format(Number(n) || 0);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (s) => { if (!s) return '—'; const [y, m, d] = s.slice(0, 10).split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);
const fileSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

let META = { stages: [], statuses: [], fileCategories: [], paymentTypes: [] };
let SETTINGS = {};
const PAY_METHODS = ['Cash', 'Bank transfer', 'Cheque', 'bKash', 'Nagad', 'Rocket', 'Card', 'Other'];

// ---------------- API ----------------
async function request(method, url, body, raw) {
  const opt = { method, headers: {} };
  if (body !== undefined) {
    if (raw) { opt.body = body; opt.headers['Content-Type'] = 'application/octet-stream'; } else { opt.body = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; }
  }
  let res;
  try { res = await fetch(url, opt); } catch (e) {
    throw new Error('Cannot reach VOID Studio. Is the black server window still open?');
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (res.status === 401 && data && data.login) { location.href = '/login.html'; throw new Error('Please sign in'); }
  if (!res.ok) {
    if (data && data.error) throw new Error(data.error);
    // Not one of the app's own messages (e.g. a Vercel error page): show the code so it can be looked up.
    const code = (String(data || '').match(/[A-Z][A-Z_]{6,}/) || [''])[0];
    throw new Error(`Server error ${res.status}${code ? ' — ' + code : ''}. ${res.status === 404 ? 'The server part of the app was not found (check that the api and lib folders were uploaded).' : 'Open Vercel → your project → Logs to see the details, or run Settings → Run system check.'}`);
  }
  return data;
}
const API = {
  get: (u) => request('GET', u),
  post: (u, b) => request('POST', u, b || {}),
  put: (u, b) => request('PUT', u, b),
  del: (u) => request('DELETE', u),
  raw: (u, file) => request('POST', u, file, true),
};

// ---------------- file uploads ----------------
// Local: the file is sent to the server on this computer.
// Cloud: the file goes straight from the browser to private Blob storage (no size limit from Vercel),
// and then the server is told about it.
let blobClient = null;
function loadBlobClient() {
  if (blobClient) return blobClient;
  blobClient = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/vendor/blob-client.js';
    s.onload = () => resolve(window.VercelBlobClient);
    s.onerror = () => { blobClient = null; reject(new Error('Could not load the upload component. Check the internet connection.')); };
    document.head.appendChild(s);
  });
  return blobClient;
}
const cleanFileName = (n) => String(n).normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-80) || 'file';
async function cloudUpload(file, prefix) {
  if (META.uploadMode === 'fake') return API.raw(`/api/_fakeblob-put?prefix=${prefix}&name=${encodeURIComponent(file.name)}`, file);
  const client = await loadBlobClient();
  try {
    return await client.uploadPresigned(`${prefix}/${cleanFileName(file.name)}`, file, {
      access: 'private', handleUploadUrl: '/api/blob-upload', multipart: file.size > 20 * 1024 * 1024, contentType: file.type || undefined,
    });
  } catch (e) { throw new Error('Upload failed: ' + (e.message || e)); }
}

// Signature & seal: turn a photo/scan on white paper into a transparent PNG, trimmed to the ink.
async function cleanSignature(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not read this image. Use a JPG or PNG.')); i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale); const h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h); const px = d.data;
    let x0 = w; let y0 = h; let x1 = -1; let y1 = -1;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i]; const g = px[i + 1]; const b = px[i + 2];
      let a = Math.max(255 - r, 255 - g, 255 - b) / 255; // how far from white
      a = a < 0.08 ? 0 : Math.min(1, (a - 0.08) / 0.92); // drop paper grain / JPG noise
      a *= px[i + 3] / 255;
      if (a > 0) {
        const k = 1 - a; // remove the white that showed through
        px[i] = Math.max(0, Math.min(255, (r - 255 * k) / a)); px[i + 1] = Math.max(0, Math.min(255, (g - 255 * k) / a)); px[i + 2] = Math.max(0, Math.min(255, (b - 255 * k) / a));
        if (a > 0.15) { const p = i / 4; const x = p % w; const y = (p - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      px[i + 3] = Math.round(a * 255);
    }
    if (x1 < 0) throw new Error('No signature found in this image — it looks blank.');
    ctx.putImageData(d, 0, 0);
    const pad = 6; x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
    const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
    out.getContext('2d').drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    const blob = await new Promise((res) => out.toBlob(res, 'image/png'));
    return new File([blob], 'signature.png', { type: 'image/png' });
  } finally { URL.revokeObjectURL(url); }
}

// ---------------- icons ----------------
const ICON = {
  dash: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
  clients: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.3 3.3 0 0 1 0 6.5M18 14.6c1.8.7 3 2.6 3.5 5.4"/>',
  projects: '<path d="M3 21V8l9-5 9 5v13"/><path d="M9 21v-7h6v7"/>',
  docs: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h7M9 17h7"/>',
  pay: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 10h19M6 15h4"/>',
  exp: '<path d="M12 3v18M17 7.5c0-1.9-2.2-3-5-3s-5 1.2-5 3.3c0 4.7 10 2.4 10 7.3 0 2-2.2 3.4-5 3.4s-5-1.2-5-3.2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 14.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1A2 2 0 1 1 7 5.1l.1.1a1.7 1.7 0 0 0 2.9-1.2V4a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  print: '<path d="M6 9V3h12v6M6 18H4v-7h16v7h-2M8 14h8v7H8z"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="M15 6l-6 6 6 6"/>', open: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  tag: '<path d="M3 12V3h9l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  cart: '<path d="M3 4h2l2.4 11h10.2L20 8H6.2"/><circle cx="9" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/>',
  truck: '<path d="M2 6h11v10H2zM13 10h4l3 3v3h-7"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ''}</svg>`;

// ---------------- UI primitives ----------------
function toast(msg, bad) {
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), bad ? 6500 : 3200);
}
function fail(e) { console.error(e); toast(e.message || String(e), true); }

function modal({ title, body, okText = 'Save', cancelText = 'Cancel', wide = false, danger = false, onOk, onOpen, hideOk = false }) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="hd"><h3>${esc(title)}</h3><button class="close" data-x aria-label="Close">×</button></div>
      <form class="bd" novalidate>${body}<div class="err" hidden></div><button type="submit" hidden></button></form>
      <div class="ft"><button class="btn ghost" data-x>${esc(cancelText)}</button>${hideOk ? '' : `<button class="btn ${danger ? 'danger' : 'gold'}" data-ok>${esc(okText)}</button>`}</div>
    </div>`;
    document.body.appendChild(ov);
    const form = $('form', ov);
    const errEl = $('.err', ov);
    const close = (v) => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    $$('[data-x]', ov).forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); close(null); }));
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(null); });
    const submit = async (e) => {
      if (e) e.preventDefault();
      errEl.hidden = true;
      const okBtn = $('[data-ok]', ov);
      if (okBtn) okBtn.disabled = true;
      try {
        const data = Object.fromEntries(new FormData(form).entries());
        const r = onOk ? await onOk(data, form) : data;
        if (r !== false) close(r === undefined ? data : r);
      } catch (err) {
        errEl.textContent = err.message; errEl.hidden = false;
      } finally { if (okBtn) okBtn.disabled = false; }
    };
    form.addEventListener('submit', submit);
    const okBtn = $('[data-ok]', ov);
    if (okBtn) okBtn.addEventListener('click', submit);
    if (onOpen) onOpen(form, close);
    const first = $('input:not([type=hidden]):not([readonly]), select, textarea', form);
    if (first) setTimeout(() => first.focus(), 30);
  });
}
// Room / Area suggestions (typed by hand; any text is allowed)
const ROOMS = ['Living Room', 'Dining Room', 'Drawing Room', 'Family Living', 'Kitchen', 'Master Bedroom', 'Bedroom 2', 'Bedroom 3', 'Child Bedroom', 'Guest Bedroom', 'Foyer / Entrance', 'Corridor', 'Balcony', 'Washroom', 'Study', 'Prayer Room', 'Store Room', 'Whole Apartment'];
const roomList = (id, used) => `<datalist id="${id}">${[...new Set([...used.filter(Boolean), ...ROOMS])].map((r) => `<option value="${esc(r)}">`).join('')}</datalist>`;
// Remembered yes/no choices (e.g. "print receipt after saving").
const pref = (k, d) => { try { const v = localStorage.getItem('void_' + k); return v === null ? d : v === '1'; } catch (_) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('void_' + k, v ? '1' : '0'); } catch (_) { /* ignore */ } };
// Open a tab straight away (inside the click, so pop-up blockers allow it) and load the document once saved.
function pendingTab() {
  const w = window.open('', '_blank');
  if (w) w.document.write('<body style="background:#2a2925;color:#cfc8b8;font:15px sans-serif;display:grid;place-items:center;height:90vh">Preparing document…</body>');
  return { go: (url) => { if (w) w.location.href = url; else window.open(url, '_blank'); }, cancel: () => { if (w) w.close(); } };
}
const receiptUrl = (paymentId) => `/slip.html?receipt=${paymentId}`;
const voucherUrl = (expenseId) => `/slip.html?voucher=${expenseId}`;

// Auto-height for multi-line description cells
function grow(t) { if (!t) return; t.style.height = 'auto'; t.style.height = Math.max(t.scrollHeight + 2, 36) + 'px'; }
const confirmBox = (title, message, okText = 'Delete', danger = true) =>
  modal({ title, body: `<p style="margin:0">${message}</p>`, okText, danger }).then((r) => r !== null);

// form field builders
const fInput = (name, label, value = '', { type = 'text', req = false, hint = '', cls = '', attrs = '' } = {}) =>
  `<div class="field ${cls}"><label>${esc(label)}${req ? ' <span class="gold">*</span>' : ''}</label><input type="${type}" name="${name}" value="${esc(value)}" ${type === 'number' ? 'step="any" min="0"' : ''} ${attrs}>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
const fText = (name, label, value = '', cls = 'span2', rows = 3) =>
  `<div class="field ${cls}"><label>${esc(label)}</label><textarea name="${name}" rows="${rows}">${esc(value)}</textarea></div>`;
const fSelect = (name, label, options, value, { req = false, cls = '', hint = '' } = {}) =>
  `<div class="field ${cls}"><label>${esc(label)}${req ? ' <span class="gold">*</span>' : ''}</label><select name="${name}">${options.map((o) => {
    const [v, t] = Array.isArray(o) ? o : [o, o];
    return `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`;
  }).join('')}</select>${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;

const stageIdx = (s) => Math.max(0, META.stages.indexOf(s));
const stageBadge = (s) => `<span class="badge s${stageIdx(s)}">${esc(s)}</span>`;
const statusBadge = (s) => {
  const cls = { Active: 'ok', 'On Hold': 'warn', Completed: 'plain', Cancelled: 'bad', Draft: 'plain', Sent: 'warn', Accepted: 'ok', Paid: 'ok', Rejected: 'bad' }[s] || 'plain';
  return `<span class="badge ${cls}">${esc(s)}</span>`;
};
const deadlineCell = (p) => {
  if (!p.deadline) return '<span class="faint">—</span>';
  if (p.status !== 'Active') return fmtDate(p.deadline);
  const d = daysBetween(today(), p.deadline);
  const tag = d < 0 ? `<div class="sub neg">${-d} days overdue</div>` : d <= 14 ? `<div class="sub" style="color:var(--amber)">in ${d} days</div>` : '';
  return fmtDate(p.deadline) + tag;
};

// ======================================================================
// Shell & router
// ======================================================================
const NAV = [
  ['Overview'],
  ['dashboard', 'Dashboard', 'dash'],
  ['Records'],
  ['clients', 'Clients', 'clients'],
  ['projects', 'Projects', 'projects'],
  ['Finance'],
  ['docs', 'Quotations & Invoices', 'docs'],
  ['payments', 'Payments', 'pay'],
  ['expenses', 'Expenses', 'exp'],
  ['Lists'],
  ['products', 'Product List', 'tag'],
  ['purchases', 'Purchase List', 'cart'],
  ['vendors', 'Vendors', 'truck'],
  ['System'],
  ['settings', 'Settings & Backup', 'settings'],
];
function renderNav(active) {
  $('#nav').innerHTML = NAV.map((n) => n.length === 1
    ? `<div class="group">${n[0]}</div>`
    : `<a href="#/${n[0]}" class="${active === n[0] ? 'on' : ''}">${icon(n[2])}<span>${n[1]}</span></a>`).join('');
}
function applyBrand() {
  const name = SETTINGS.company_name || 'VOID INTERIOR STUDIO';
  const parts = name.split(' ');
  $('#brandName').textContent = parts[0];
  $('#brandSub').textContent = parts.slice(1).join(' ') || SETTINGS.tagline || '';
  const logo = '/api/logo?t=' + encodeURIComponent(SETTINGS.logo || '0');
  $('#brandLogo').src = logo;
  $('link[rel=icon]').href = logo;
  document.title = `${name} — Studio Manager`;
}

function page({ title, crumb = '', actions = '', body = '' }) {
  $('#main').innerHTML = `<div class="topbar"><div>${crumb ? `<div class="crumb">${crumb}</div>` : ''}<h1>${esc(title)}</h1></div><div class="actions">${actions}</div></div><div class="content">${body}</div>`;
  return $('#main .content');
}

// Unsaved-changes guard (BOQ and document editors)
let DIRTY = null;
let lastHash = location.hash;
window.addEventListener('beforeunload', (e) => { if (DIRTY) { e.preventDefault(); e.returnValue = ''; } });

async function route() {
  if (DIRTY && location.hash !== lastHash) {
    if (!window.confirm('You have unsaved changes. Leave without saving?')) { history.replaceState(null, '', lastHash); return; }
    DIRTY = null;
  }
  lastHash = location.hash;
  const parts = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/').map(decodeURIComponent);
  const [view, id, sub] = parts;
  renderNav(view === 'doc' ? 'docs' : view);
  window.scrollTo(0, 0);
  try {
    if (view === 'dashboard') await viewDashboard();
    else if (view === 'clients' && id) await viewClient(+id);
    else if (view === 'clients') await viewClients();
    else if (view === 'projects' && id) await viewProject(+id, sub || 'overview');
    else if (view === 'projects') await viewProjects();
    else if (view === 'docs' && id) await viewDoc(+id);
    else if (view === 'docs') await viewDocs(sub);
    else if (view === 'payments') await viewPayments();
    else if (view === 'expenses') await viewExpenses();
    else if (view === 'settings') await viewSettings();
    else if (view === 'products') await viewCatalog('product');
    else if (view === 'purchases') await viewCatalog('purchase');
    else if (view === 'vendors') await viewVendors();
    else location.hash = '#/dashboard';
  } catch (e) {
    page({ title: 'Something went wrong', body: `<div class="card"><div class="bd"><p class="neg">${esc(e.message)}</p><a class="btn" href="#/dashboard">Back to dashboard</a></div></div>` });
  }
}
window.addEventListener('hashchange', route);
const go = (h) => { if (location.hash === h) route(); else location.hash = h; };

// ======================================================================
// Dashboard
// ======================================================================
function barChart(monthly) {
  const W = 760; const H = 280; const L = 64; const B = 34; const T = 14;
  const max = Math.max(1, ...monthly.flatMap((m) => [m.received, m.expenses]));
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const top = Math.ceil(max / step) * step;
  const iw = W - L - 10; const ih = H - B - T; const gw = iw / monthly.length; const bw = Math.min(16, gw / 3);
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const y = T + ih - (ih * i) / 4;
    g += `<line x1="${L}" x2="${W - 10}" y1="${y}" y2="${y}" stroke="#24231f"/><text x="${L - 10}" y="${y + 4}" text-anchor="end" fill="#6a665e" font-size="11">${esc(moneyShort((top * i) / 4).replace('৳ ', ''))}</text>`;
  }
  monthly.forEach((m, i) => {
    const x = L + gw * i + gw / 2;
    const h1 = (m.received / top) * ih; const h2 = (m.expenses / top) * ih;
    const [y, mo] = m.month.split('-');
    g += `<rect x="${x - bw - 1}" y="${T + ih - h1}" width="${bw}" height="${Math.max(h1, 0)}" rx="2" fill="url(#gg)"><title>${MONTHS[+mo - 1]} ${y} received: ${money(m.received)}</title></rect>`;
    g += `<rect x="${x + 1}" y="${T + ih - h2}" width="${bw}" height="${Math.max(h2, 0)}" rx="2" fill="#5a5547"><title>${MONTHS[+mo - 1]} ${y} expenses: ${money(m.expenses)}</title></rect>`;
    g += `<text x="${x}" y="${H - 12}" text-anchor="middle" fill="#9a958a" font-size="11">${MONTHS[+mo - 1]}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly payments received and expenses"><defs><linearGradient id="gg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e3c67f"/><stop offset="1" stop-color="#a8832f"/></linearGradient></defs>${g}</svg>`;
}

async function viewDashboard() {
  const [d, meta] = await Promise.all([API.get('/api/dashboard'), API.get('/api/meta')]);
  META = meta;
  const t = d.totals;
  const maxStage = Math.max(1, ...d.stages.map((s) => s.count));
  const body = `
    ${meta.sampleData ? `<div class="notice"><div><strong class="gold">You are looking at sample data.</strong> <span class="muted">Explore freely — when you are ready for real clients, clear it in Settings.</span></div><a class="btn sm" href="#/settings">Go to Settings</a></div>` : ''}
    <div class="tiles">
      <div class="tile"><div class="k">Project revenue</div><div class="v gold">${moneyShort(t.contract_value)}</div><div class="s">Total contract value · ${t.active} active</div></div>
      <div class="tile"><div class="k">Collected</div><div class="v">${moneyShort(t.received)}</div><div class="s">All payments received</div></div>
      <div class="tile"><div class="k">Receivables</div><div class="v">${moneyShort(t.receivables)}</div><div class="s">Still to collect</div></div>
      <div class="tile"><div class="k">Expenses</div><div class="v">${moneyShort(t.expenses)}</div><div class="s">Spent on projects</div></div>
      <div class="tile"><div class="k">Profit</div><div class="v ${t.profit < 0 ? 'neg' : ''}">${moneyShort(t.profit)}</div><div class="s">Collected − expenses · projected ${moneyShort(t.projected_profit)}</div></div>
    </div>
    <div class="cols">
      <div class="card"><div class="hd"><h3>Cash flow — last 12 months</h3><div class="legend"><span><i style="background:#c9a24a"></i>Received</span><span><i style="background:#5a5547"></i>Expenses</span></div></div><div class="bd chart">${barChart(d.monthly)}</div></div>
      <div class="card"><div class="hd"><h3>Project stages</h3><a href="#/projects">All projects</a></div><div class="bd pipeline">
        ${d.stages.map((s) => `<div class="row"><div><a href="#/projects" data-stage="${esc(s.stage)}" class="stagelink">${esc(s.stage)}</a><div class="faint" style="font-size:12px">${moneyShort(s.value)} contract value</div></div><div class="serif" style="font-size:24px">${s.count}</div><div class="bar"><i style="width:${(s.count / maxStage) * 100}%"></i></div></div>`).join('')}
        <div class="row"><div class="muted">Clients</div><div class="serif" style="font-size:24px">${t.clients}</div></div>
      </div></div>
    </div>
    <div class="cols three">
      <div class="card"><div class="hd"><h3>Upcoming deadlines</h3></div><div class="bd flush list">
        ${d.deadlines.length ? d.deadlines.map((p) => `<a class="item" href="#/projects/${p.id}"><div><div class="t">${esc(p.name)}</div><div class="s">${esc(p.client_name || '')} · ${esc(p.stage)}</div></div><div style="text-align:right"><div class="${p.overdue ? 'neg' : ''}">${fmtDate(p.deadline)}</div><div class="s">${p.overdue ? 'Overdue' : 'in ' + daysBetween(d.today, p.deadline) + ' days'}</div></div></a>`).join('') : '<div class="empty">No active deadlines</div>'}
      </div></div>
      <div class="card"><div class="hd"><h3>Top receivables</h3></div><div class="bd flush list">
        ${d.receivables.length ? d.receivables.map((p) => `<a class="item" href="#/projects/${p.id}/payments"><div><div class="t">${esc(p.name)}</div><div class="s">${esc(p.client_name || '')} · paid ${Math.round((p.received / (p.contract_value || 1)) * 100)}%</div></div><div class="gold mono">${money(p.due)}</div></a>`).join('') : '<div class="empty">Nothing outstanding</div>'}
      </div></div>
      <div class="card"><div class="hd"><h3>Recent payments</h3><a href="#/payments">View all</a></div><div class="bd flush list">
        ${d.recentPayments.length ? d.recentPayments.map((p) => `<a class="item" href="#/projects/${p.project_id}/payments"><div><div class="t">${esc(p.project_name)}</div><div class="s">${fmtDate(p.date)} · ${esc(p.type)}${p.method ? ' · ' + esc(p.method) : ''}</div></div><div class="pos mono">${money(p.amount)}</div></a>`).join('') : '<div class="empty">No payments yet</div>'}
      </div></div>
    </div>`;
  const el = page({ title: 'Dashboard', crumb: esc(SETTINGS.company_name || ''), actions: `<a class="btn" href="#/clients" data-new-client>${icon('plus')}Client</a><button class="btn gold" id="newProj">${icon('plus')}New project</button>`, body });
  $('#newProj').onclick = () => projectForm().then((p) => p && go(`#/projects/${p.id}`));
  $$('.stagelink', el).forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); sessionStorage.setItem('projStage', a.dataset.stage); go('#/projects'); }));
  $('[data-new-client]').onclick = (e) => { e.preventDefault(); clientForm().then((c) => c && go(`#/clients/${c.id}`)); };
}

// ======================================================================
// Clients
// ======================================================================
function clientForm(c = {}) {
  return modal({
    title: c.id ? 'Edit client' : 'New client',
    body: `<div class="grid2">
      ${fInput('name', 'Client name', c.name, { req: true })}
      ${fInput('company', 'Company', c.company)}
      ${fInput('phone', 'Phone', c.phone, { type: 'tel' })}
      ${fInput('email', 'Email', c.email, { type: 'email' })}
      ${fText('address', 'Address', c.address, 'span2', 2)}
      ${fText('notes', 'Notes', c.notes)}
    </div>`,
    onOk: async (data) => {
      const r = c.id ? await API.put(`/api/clients/${c.id}`, data) : await API.post('/api/clients', data);
      toast(c.id ? 'Client updated' : 'Client added');
      return r;
    },
  });
}
async function deleteClient(c) {
  if (c.project_count) return toast(`${c.name} has ${c.project_count} project(s). Delete those projects first.`, true);
  if (!(await confirmBox('Delete client?', `This permanently removes <strong>${esc(c.name)}</strong>. A backup is kept automatically.`))) return false;
  await API.del(`/api/clients/${c.id}`);
  toast('Client deleted');
  return true;
}

async function viewClients() {
  const el = page({
    title: 'Clients', crumb: 'Records',
    actions: `<a class="btn" href="/api/export/csv/clients">${icon('download')}Export CSV</a><button class="btn gold" id="add">${icon('plus')}Add client</button>`,
    body: `<div class="toolbar"><div class="search">${icon('search')}<input type="search" id="q" placeholder="Search name, company, phone, email…"></div><div class="spacer"></div><span class="muted" id="cnt"></span></div><div class="card"><div class="bd flush tablewrap" id="list"></div></div>`,
  });
  const q = $('#q', el);
  q.value = sessionStorage.getItem('clientQ') || '';
  let rows = [];
  const load = async () => {
    sessionStorage.setItem('clientQ', q.value);
    rows = await API.get('/api/clients?q=' + encodeURIComponent(q.value));
    $('#cnt').textContent = `${rows.length} client${rows.length === 1 ? '' : 's'}`;
    $('#list').innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Client</th><th>Phone</th><th>Email</th><th class="num">Projects</th><th class="num">Total contract value</th><th></th></tr></thead><tbody>
      ${rows.map((c, i) => `<tr class="click" data-i="${i}"><td><strong>${esc(c.name)}</strong>${c.company ? `<div class="sub">${esc(c.company)}</div>` : ''}</td><td>${esc(c.phone) || '<span class="faint">—</span>'}</td><td>${esc(c.email) || '<span class="faint">—</span>'}</td><td class="num">${c.project_count}</td><td class="num">${money(c.total_value)}</td>
      <td class="acts"><button class="btn sm icon" data-edit="${i}" title="Edit">${icon('edit')}</button><button class="btn sm icon danger" data-del="${i}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}
    </tbody></table>` : `<div class="empty"><div class="big">${q.value ? 'No matching clients' : 'No clients yet'}</div>${q.value ? 'Try a different search.' : 'Add your first client to get started.'}</div>`;
  };
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 200); });
  $('#add').onclick = () => clientForm().then((c) => c && load());
  $('#list').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'); const dl = e.target.closest('[data-del]'); const tr = e.target.closest('tr[data-i]');
    try {
      if (ed) { e.stopPropagation(); if (await clientForm(rows[ed.dataset.edit])) load(); } else if (dl) { e.stopPropagation(); if (await deleteClient(rows[dl.dataset.del])) load(); } else if (tr) go(`#/clients/${rows[tr.dataset.i].id}`);
    } catch (err) { fail(err); }
  });
  await load();
  q.focus();
}

async function viewClient(id) {
  const c = await API.get(`/api/clients/${id}`);
  const tot = c.projects.reduce((a, p) => ({ v: a.v + p.contract_value, r: a.r + p.received, d: a.d + Math.max(p.due, 0) }), { v: 0, r: 0, d: 0 });
  const el = page({
    title: c.name, crumb: '<a href="#/clients">Clients</a>',
    actions: `<button class="btn" id="edit">${icon('edit')}Edit</button><button class="btn danger" id="del">${icon('trash')}Delete</button><button class="btn gold" id="np">${icon('plus')}New project</button>`,
    body: `<div class="tiles" style="grid-template-columns:repeat(4,1fr)">
      <div class="tile"><div class="k">Projects</div><div class="v">${c.projects.length}</div></div>
      <div class="tile"><div class="k">Contract value</div><div class="v gold">${moneyShort(tot.v)}</div></div>
      <div class="tile"><div class="k">Paid</div><div class="v">${moneyShort(tot.r)}</div></div>
      <div class="tile"><div class="k">Due</div><div class="v">${moneyShort(tot.d)}</div></div></div>
    <div class="cols" style="grid-template-columns:1fr 2fr">
      <div class="card"><div class="hd"><h3>Contact</h3></div><div class="bd"><dl class="kv">
        <dt>Company</dt><dd>${esc(c.company) || '—'}</dd><dt>Phone</dt><dd>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}</dd>
        <dt>Email</dt><dd>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '—'}</dd><dt>Address</dt><dd>${nl2br(c.address) || '—'}</dd>
        <dt>Notes</dt><dd>${nl2br(c.notes) || '—'}</dd><dt>Added</dt><dd>${fmtDate(c.created_at)}</dd></dl></div></div>
      <div class="card"><div class="hd"><h3>Projects</h3></div><div class="bd flush tablewrap">${projectTable(c.projects, false)}</div></div>
    </div>`,
  });
  $('#edit').onclick = () => clientForm(c).then((r) => r && route());
  $('#del').onclick = async () => { try { if (await deleteClient({ ...c, project_count: c.projects.length })) go('#/clients'); } catch (e) { fail(e); } };
  $('#np').onclick = () => projectForm({ client_id: c.id }).then((p) => p && go(`#/projects/${p.id}`));
  bindProjectRows(el);
}

// ======================================================================
// Projects
// ======================================================================
async function projectForm(p = {}) {
  const clients = await API.get('/api/clients');
  if (!clients.length) {
    toast('Add a client first — every project belongs to a client.', true);
    const c = await clientForm();
    if (!c) return null;
    return projectForm({ ...p, client_id: c.id });
  }
  return modal({
    title: p.id ? 'Edit project' : 'New project', wide: true,
    body: `<div class="grid3">
      ${fInput('name', 'Project name', p.name, { req: true, cls: 'span2' })}
      ${fSelect('client_id', 'Client', [['', 'Choose a client…'], ...clients.map((c) => [c.id, c.company ? `${c.name} — ${c.company}` : c.name])], p.client_id || '', { req: true })}
      ${fInput('address', 'Site address', p.address, { cls: 'span3' })}
      ${fInput('floor_area', 'Floor area', p.floor_area || '', { type: 'number' })}
      ${fSelect('area_unit', 'Area unit', [['sft', 'sq ft (sft)'], ['sqm', 'sq metre (sqm)']], p.area_unit || 'sft')}
      ${fInput('budget', "Client's budget (৳)", p.budget || '', { type: 'number' })}
      ${fInput('contract_value', 'Contract value (৳)', p.contract_value || '', { type: 'number', hint: 'Filled in automatically when you mark a quotation as Accepted.' })}
      ${fInput('start_date', 'Start date', p.start_date || (p.id ? '' : today()), { type: 'date' })}
      ${fInput('deadline', 'Deadline', p.deadline, { type: 'date' })}
      ${fSelect('stage', 'Stage', META.stages, p.stage || META.stages[0])}
      ${fSelect('status', 'Status', META.statuses, p.status || 'Active')}
      <div></div>
      ${fText('notes', 'Notes', p.notes, 'span3')}
    </div>`,
    onOk: async (data) => {
      const r = p.id ? await API.put(`/api/projects/${p.id}`, data) : await API.post('/api/projects', data);
      toast(p.id ? 'Project updated' : `Project ${r.code} created`);
      return r;
    },
  });
}

function projectTable(rows, showClient = true) {
  if (!rows.length) return '<div class="empty"><div class="big">No projects yet</div>Create a project to start tracking it.</div>';
  return `<table class="tbl"><thead><tr><th>Project</th>${showClient ? '<th>Client</th>' : ''}<th>Stage</th><th>Deadline</th><th class="num">Contract</th><th class="num">Received</th><th class="num">Due</th></tr></thead><tbody>
  ${rows.map((p) => `<tr class="click" data-pid="${p.id}"><td><strong>${esc(p.name)}</strong><div class="sub">${esc(p.code)}${p.status !== 'Active' ? ' · ' + esc(p.status) : ''}</div></td>${showClient ? `<td>${esc(p.client_name || '')}<div class="sub">${esc(p.client_company || '')}</div></td>` : ''}
    <td>${stageBadge(p.stage)}</td><td>${deadlineCell(p)}</td><td class="num">${money(p.contract_value)}</td><td class="num">${money(p.received)}</td><td class="num ${p.due > 0 ? 'gold' : p.due < 0 ? 'neg' : 'faint'}">${money(p.due)}</td></tr>`).join('')}
  </tbody><tfoot><tr><td colspan="${showClient ? 4 : 3}">${rows.length} project${rows.length === 1 ? '' : 's'}</td><td class="num">${money(rows.reduce((s, p) => s + p.contract_value, 0))}</td><td class="num">${money(rows.reduce((s, p) => s + p.received, 0))}</td><td class="num">${money(rows.reduce((s, p) => s + p.due, 0))}</td></tr></tfoot></table>`;
}
function bindProjectRows(el) {
  el.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-pid]'); if (tr) go(`#/projects/${tr.dataset.pid}`); });
}

async function viewProjects() {
  const el = page({
    title: 'Projects', crumb: 'Records',
    actions: `<a class="btn" href="/api/export/csv/projects">${icon('download')}Export CSV</a><button class="btn gold" id="add">${icon('plus')}New project</button>`,
    body: `<div class="toolbar"><div class="search">${icon('search')}<input type="search" id="q" placeholder="Search project, code, address, client…"></div>
      <select id="stage"><option value="">All stages</option>${META.stages.map((s) => `<option>${esc(s)}</option>`).join('')}</select>
      <select id="status"><option value="">All statuses</option>${META.statuses.map((s) => `<option>${esc(s)}</option>`).join('')}</select></div>
      <div class="card"><div class="bd flush tablewrap" id="list"></div></div>`,
  });
  const q = $('#q'); const st = $('#stage'); const ss = $('#status');
  q.value = sessionStorage.getItem('projQ') || ''; st.value = sessionStorage.getItem('projStage') || ''; ss.value = sessionStorage.getItem('projStatus') || '';
  const load = async () => {
    sessionStorage.setItem('projQ', q.value); sessionStorage.setItem('projStage', st.value); sessionStorage.setItem('projStatus', ss.value);
    const rows = await API.get(`/api/projects?q=${encodeURIComponent(q.value)}&stage=${encodeURIComponent(st.value)}&status=${encodeURIComponent(ss.value)}`);
    $('#list').innerHTML = projectTable(rows);
  };
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 200); });
  st.onchange = ss.onchange = () => load().catch(fail);
  $('#add').onclick = () => projectForm().then((p) => p && go(`#/projects/${p.id}`));
  bindProjectRows($('#list'));
  await load();
}

const TABS = [['overview', 'Overview'], ['boq', 'BOQ'], ['payments', 'Payments'], ['expenses', 'Expenses'], ['docs', 'Quotations & Invoices'], ['files', 'Drawings & Files']];

async function viewProject(id, tab) {
  const p = await API.get(`/api/projects/${id}`);
  const si = stageIdx(p.stage);
  const counts = { boq: p.boq.length, payments: p.payments.length, expenses: p.expense_list.length, docs: p.docs.length, files: p.files.length };
  const paidPct = p.contract_value ? Math.min(100, Math.round((p.received / p.contract_value) * 100)) : 0;
  const el = page({
    title: p.name,
    crumb: `<a href="#/projects">Projects</a> · ${esc(p.code)} · <a href="#/clients/${p.client_id}">${esc(p.client_name)}</a>`,
    actions: `${statusBadge(p.status)}<button class="btn" id="edit">${icon('edit')}Edit</button><button class="btn danger" id="del">${icon('trash')}Delete</button>`,
    body: `
    <div class="stepper">${META.stages.map((s, i) => `<button class="step ${i < si ? 'done' : ''} ${i === si ? 'cur' : ''}" data-stage="${esc(s)}" title="Move project to this stage"><div class="n">${i === META.stages.length - 1 ? 'Handover' : 'Stage ' + (i + 1)}</div><div class="t">${i < si ? '✓ ' : ''}${esc(s)}</div></button>`).join('')}</div>
    <div class="tiles">
      <div class="tile"><div class="k">Contract value</div><div class="v gold">${moneyShort(p.contract_value)}</div><div class="s">${p.budget ? 'Budget ' + moneyShort(p.budget) : 'No budget set'}</div></div>
      <div class="tile"><div class="k">Received</div><div class="v">${moneyShort(p.received)}</div><div class="s">${paidPct}% of contract</div></div>
      <div class="tile"><div class="k">Due</div><div class="v ${p.due < 0 ? 'neg' : ''}">${moneyShort(p.due)}</div><div class="s">${p.due < 0 ? 'Received more than contract' : 'Balance to collect'}</div></div>
      <div class="tile"><div class="k">Expenses</div><div class="v">${moneyShort(p.expenses)}</div><div class="s">${counts.expenses} ${counts.expenses === 1 ? "entry" : "entries"}</div></div>
      <div class="tile"><div class="k">Profit</div><div class="v ${p.profit < 0 ? 'neg' : ''}">${moneyShort(p.profit)}</div><div class="s">Projected ${moneyShort(p.projected_profit)}</div></div>
    </div>
    <div class="tabs">${TABS.map(([k, t]) => `<a href="#/projects/${id}/${k}" class="${tab === k ? 'on' : ''}">${t}${counts[k] !== undefined ? `<span class="cnt">${counts[k]}</span>` : ''}</a>`).join('')}</div>
    <div id="tab"></div>`,
  });
  $('#edit').onclick = () => projectForm(p).then((r) => r && route());
  $('#del').onclick = async () => {
    const extra = [counts.payments && `${counts.payments} payments`, counts.expenses && `${counts.expenses} expenses`, counts.docs && `${counts.docs} quotations/invoices`, counts.files && `${counts.files} files`].filter(Boolean).join(', ');
    if (!(await confirmBox('Delete project?', `This permanently deletes <strong>${esc(p.name)}</strong>${extra ? ` and its ${extra}` : ''}. A backup is kept automatically.`))) return;
    try { await API.del(`/api/projects/${id}`); toast('Project deleted'); go('#/projects'); } catch (e) { fail(e); }
  };
  $$('.step', el).forEach((b) => b.onclick = async () => {
    if (b.dataset.stage === p.stage) return;
    try { await API.put(`/api/projects/${id}/stage`, { stage: b.dataset.stage }); toast(`Moved to ${b.dataset.stage}`); route(); } catch (e) { fail(e); }
  });
  const box = $('#tab');
  if (tab === 'boq') return tabBoq(p, box);
  if (tab === 'payments') return tabPayments(p, box);
  if (tab === 'expenses') return tabExpenses(p, box);
  if (tab === 'docs') return tabDocs(p, box);
  if (tab === 'files') return tabFiles(p, box);
  return tabOverview(p, box, paidPct);
}

// ---------------- Project at a glance (chart) ----------------
// One donut shows where the whole contract stands: what has been spent, what is kept as profit so far,
// and what the client still owes. Bars beside it break the spending down by vendor type or vendor.
// Colours validated for the dark panel (dataviz validator, all checks pass).
const PV = { spent: '#d55181', profit: '#ae872e', collect: '#3987e5' };

function projectSplit(p) {
  const C = Math.max(p.contract_value, 0); const R = Math.max(p.received, 0); const E = Math.max(p.expenses, 0);
  const covered = Math.min(E, R);
  const parts = [
    E > R
      ? { key: 'spent', label: 'Spent — paid from client money', note: 'Covered by what the client has paid so far', value: covered, color: PV.spent }
      : { key: 'spent', label: 'Spent on the project', note: 'Paid to suppliers, labour and contractors', value: covered, color: PV.spent },
    { key: 'over', label: 'Spent beyond money received', note: 'Paid out before the client paid it — not yet covered', value: Math.max(E - R, 0), color: PV.spent, hatch: true },
    { key: 'profit', label: 'Profit so far', note: 'Money received minus everything spent', value: Math.max(R - E, 0), color: PV.profit },
    { key: 'collect', label: 'Still to collect', note: 'Contract value the client has not paid yet', value: Math.max(C - R, 0), color: PV.collect },
  ].filter((x) => x.value > 0.005);
  const total = parts.reduce((s, x) => s + x.value, 0);
  return { parts, total, C, R, E };
}

function donutSvg(parts, total, center) {
  const S = 240; const cx = S / 2; const cy = S / 2; const r1 = 108; const r0 = 74; // outer / inner radius
  const gap = parts.length > 1 ? 0.012 : 0; // 2px-ish surface gap between segments (radians)
  const pt = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  let a = 0;
  const paths = parts.map((x, i) => {
    const sweep = (x.value / total) * Math.PI * 2;
    const a0 = a + gap / 2; const a1 = a + sweep - gap / 2;
    a += sweep;
    let d;
    if (sweep >= Math.PI * 2 - 1e-6) {
      // a single segment: full ring
      d = `M ${cx} ${cy - r1} A ${r1} ${r1} 0 1 1 ${cx - 0.01} ${cy - r1} Z M ${cx} ${cy - r0} A ${r0} ${r0} 0 1 0 ${cx - 0.01} ${cy - r0} Z`;
    } else {
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const [x0, y0] = pt(r1, a0); const [x1, y1] = pt(r1, a1); const [x2, y2] = pt(r0, a1); const [x3, y3] = pt(r0, a0);
      d = `M ${x0} ${y0} A ${r1} ${r1} 0 ${big} 1 ${x1} ${y1} L ${x2} ${y2} A ${r0} ${r0} 0 ${big} 0 ${x3} ${y3} Z`;
    }
    return `<path d="${d}" fill="${x.hatch ? 'url(#pvHatch)' : x.color}" fill-rule="evenodd" data-i="${i}" class="seg"></path>`;
  }).join('');
  return `<svg viewBox="0 0 ${S} ${S}" role="img" aria-label="${esc(parts.map((x) => `${x.label} ${money(x.value)}`).join(', '))}">
    <defs><pattern id="pvHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${PV.spent}" opacity=".35"/><rect width="3" height="7" fill="${PV.spent}"/></pattern></defs>
    ${paths}
    <text x="${cx}" y="${cy - 16}" text-anchor="middle" class="d-k">${esc(center.k)}</text>
    <text x="${cx}" y="${cy + 12}" text-anchor="middle" class="d-v">${esc(center.v)}</text>
    <text x="${cx}" y="${cy + 34}" text-anchor="middle" class="d-s">${esc(center.s)}</text>
  </svg>`;
}

function spendBars(rows, total) {
  if (!rows.length) return '<div class="faint" style="padding:18px 0">No expenses recorded yet.</div>';
  const max = Math.max(...rows.map((r) => r.value));
  return rows.map((r, i) => `<div class="sb" data-b="${i}">
    <div class="sb-top"><span class="sb-n">${esc(r.label)}</span><span class="sb-v">${money(Math.round(r.value))} <span class="faint">${Math.round((r.value / total) * 100)}%</span></span></div>
    <div class="sb-track"><i style="width:${Math.max((r.value / max) * 100, 1.5)}%"></i></div></div>`).join('');
}
function groupSpend(list, keyFn, limit = 6) {
  const m = new Map();
  for (const e of list) { const k = keyFn(e) || 'Not assigned'; m.set(k, (m.get(k) || 0) + e.amount); }
  let rows = [...m.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
  if (rows.length > limit) {
    const rest = rows.slice(limit - 1);
    rows = rows.slice(0, limit - 1).concat([{ label: `Others (${rest.length})`, value: rest.reduce((s, r) => s + r.value, 0) }]);
  }
  return rows;
}

function projectChartCard(p) {
  const { parts, total, C, R, E } = projectSplit(p);
  if (!total) {
    return `<div class="card pchart"><div class="hd"><h3>Project at a glance</h3></div><div class="bd"><div class="empty" style="padding:28px 10px"><div class="big">Nothing to show yet</div>Set the contract value (or accept a quotation) and record payments and expenses — the chart fills in automatically.</div></div></div>`;
  }
  const pctCollected = C ? Math.min(100, Math.round((R / C) * 100)) : 0;
  const center = C ? { k: 'CONTRACT VALUE', v: moneyShort(C), s: `${pctCollected}% collected` } : { k: 'SPENT SO FAR', v: moneyShort(E), s: 'No contract value yet' };
  const margin = R ? Math.round(((R - E) / R) * 100) : null;
  const spentPct = C ? Math.round((E / C) * 100) : null;
  return `<div class="card pchart"><div class="hd"><h3>Project at a glance</h3><span class="muted" style="font-size:13px">${C ? `Contract ${money(C)}` : ''}</span></div>
    <div class="bd pc-grid">
      <div class="pc-donut">${donutSvg(parts, total, center)}<div class="pc-tip" hidden></div></div>
      <div class="pc-legend">
        ${parts.map((x, i) => `<div class="lg" data-i="${i}">
          <span class="sw ${x.hatch ? 'hatch' : ''}" style="background:${x.color}"></span>
          <div class="lg-t"><div class="lg-n">${esc(x.label)}</div><div class="lg-d">${esc(x.note)}</div></div>
          <div class="lg-v"><div>${money(Math.round(x.value))}</div><div class="faint">${Math.round((x.value / total) * 100)}%</div></div></div>`).join('')}
        <div class="pc-facts">
          <div><span class="faint">Received</span><b>${money(R)}</b></div>
          <div><span class="faint">Spent</span><b>${money(E)}${spentPct !== null ? ` <span class="faint">· ${spentPct}% of contract</span>` : ''}</b></div>
          <div><span class="faint">Profit margin so far</span><b class="${margin !== null && margin < 0 ? 'neg' : ''}">${margin === null ? '—' : margin + '%'}</b></div>
        </div>
      </div>
      <div class="pc-spend">
        <div class="pc-sh"><span>Where the money was spent</span><span class="seg2"><button type="button" class="on" data-g="type">By type</button><button type="button" data-g="vendor">By vendor</button></span></div>
        <div id="pcBars">${spendBars(groupSpend(p.expense_list, (e) => e.vendor_type), E)}</div>
      </div>
    </div></div>`;
}

function bindProjectChart(p, root) {
  const card = $('.pchart', root); if (!card || !$('.pc-donut', card)) return;
  const { parts, total } = projectSplit(p);
  const tip = $('.pc-tip', card);
  const wrap = $('.pc-donut', card);
  const show = (i, ev) => {
    const x = parts[i]; if (!x) return;
    $$('.seg', card).forEach((s) => s.classList.toggle('dim', +s.dataset.i !== i));
    $$('.lg', card).forEach((l) => l.classList.toggle('on', +l.dataset.i === i));
    tip.innerHTML = `<b>${esc(x.label)}</b><div>${money(Math.round(x.value))} · ${Math.round((x.value / total) * 100)}%</div>`;
    tip.hidden = false;
    if (ev) { const r = wrap.getBoundingClientRect(); tip.style.left = (ev.clientX - r.left + 14) + 'px'; tip.style.top = (ev.clientY - r.top + 10) + 'px'; } else { tip.style.left = '50%'; tip.style.top = '6px'; }
  };
  const hide = () => { tip.hidden = true; $$('.seg', card).forEach((s) => s.classList.remove('dim')); $$('.lg', card).forEach((l) => l.classList.remove('on')); };
  $$('.seg', card).forEach((s) => { s.addEventListener('mousemove', (e) => show(+s.dataset.i, e)); s.addEventListener('mouseleave', hide); });
  $$('.lg', card).forEach((l) => { l.addEventListener('mouseenter', () => show(+l.dataset.i)); l.addEventListener('mouseleave', hide); });
  $$('.seg2 button', card).forEach((b) => b.onclick = () => {
    $$('.seg2 button', card).forEach((x) => x.classList.toggle('on', x === b));
    const key = b.dataset.g === 'vendor' ? (e) => e.paid_to : (e) => e.vendor_type;
    $('#pcBars', card).innerHTML = spendBars(groupSpend(p.expense_list, key), p.expenses);
  });
}

function tabOverview(p, box, paidPct) {
  const left = p.deadline ? daysBetween(today(), p.deadline) : null;
  const rate = p.floor_area ? p.contract_value / p.floor_area : 0;
  box.innerHTML = `${projectChartCard(p)}<div class="cols even">
    <div class="card"><div class="hd"><h3>Project details</h3></div><div class="bd"><dl class="kv">
      <dt>Project code</dt><dd>${esc(p.code)}</dd>
      <dt>Client</dt><dd><a href="#/clients/${p.client_id}">${esc(p.client_name)}</a>${p.client && p.client.phone ? ` · ${esc(p.client.phone)}` : ''}</dd>
      <dt>Site address</dt><dd>${esc(p.address) || '—'}</dd>
      <dt>Floor area</dt><dd>${p.floor_area ? fmtNum(p.floor_area) + ' ' + esc(p.area_unit) : '—'}</dd>
      <dt>Start date</dt><dd>${fmtDate(p.start_date)}</dd>
      <dt>Deadline</dt><dd>${fmtDate(p.deadline)}${left !== null && p.status === 'Active' ? ` <span class="${left < 0 ? 'neg' : 'muted'}">(${left < 0 ? -left + ' days overdue' : left + ' days left'})</span>` : ''}</dd>
      <dt>Stage</dt><dd>${stageBadge(p.stage)}</dd>
      <dt>Status</dt><dd>${statusBadge(p.status)}</dd>
      <dt>Notes</dt><dd>${nl2br(p.notes) || '—'}</dd>
    </dl></div></div>
    <div class="card"><div class="hd"><h3>Money at a glance</h3></div><div class="bd">
      <div class="row-gap" style="justify-content:space-between;margin-bottom:8px"><span class="muted">Collected ${paidPct}%</span><span>${money(p.received)} of ${money(p.contract_value)}</span></div>
      <div class="progress"><i style="width:${paidPct}%"></i></div>
      <dl class="kv" style="margin-top:22px">
        <dt>Client budget</dt><dd>${money(p.budget)}</dd>
        <dt>BOQ total</dt><dd>${money(p.boq_total)} ${p.budget && p.boq_total > p.budget ? '<span class="badge warn plain">Over budget</span>' : ''}</dd>
        <dt>Contract value</dt><dd class="gold">${money(p.contract_value)}</dd>
        ${rate ? `<dt>Rate per ${esc(p.area_unit)}</dt><dd>${money(Math.round(rate))}</dd>` : ''}
        <dt>Received</dt><dd class="pos">${money(p.received)}</dd>
        <dt>Due</dt><dd>${money(p.due)}</dd>
        <dt>Expenses</dt><dd>${money(p.expenses)}</dd>
        <dt>Profit so far</dt><dd class="${p.profit < 0 ? 'neg' : ''}">${money(p.profit)}</dd>
        <dt>Projected profit</dt><dd>${money(p.projected_profit)} <span class="faint">(contract − expenses)</span></dd>
      </dl>
    </div></div></div>`;
  bindProjectChart(p, box);
}

// ---------------- BOQ editor ----------------
function tabBoq(p, box) {
  let rows = p.boq.map((r) => ({ ...r }));
  if (!rows.length) rows = [blankBoqRow('')];
  const dimsOf = (r) => ['length', 'width', 'height'].map((k) => r[k]).filter((v) => v !== null && v !== '' && v !== undefined && num(v) !== 0);
  const qtyOf = (r) => { const d = dimsOf(r); return d.length ? (num(r.nos) || 1) * d.reduce((a, v) => a * num(v), 1) : num(r.quantity); };
  const round2 = (n) => Math.round(n * 100) / 100;
  const markDirty = () => { DIRTY = 'boq'; $('#boqSave').disabled = false; $('#dirtyNote').hidden = false; };
  const val = (v) => (v === null || v === undefined ? '' : v);

  function rowHtml(r, i) {
    const auto = dimsOf(r).length > 0;
    return `<tr data-i="${i}"><td class="idx">${i + 1}</td>
      <td style="min-width:200px"><input data-k="description" value="${esc(val(r.description))}" placeholder="Type to search Product List…"></td>
      <td style="min-width:220px"><textarea data-k="details" rows="1" class="grow" placeholder="Description / specification">${esc(val(r.details))}</textarea></td>
      <td style="width:70px;min-width:70px"><input data-k="unit" value="${esc(val(r.unit))}" placeholder="sft" list="boqUnits"></td>
      <td style="width:64px"><input class="n" data-k="nos" value="${esc(val(r.nos))}" inputmode="decimal"></td>
      <td style="width:66px"><input class="n" data-k="length" value="${esc(val(r.length))}" inputmode="decimal" placeholder="—"></td>
      <td style="width:66px"><input class="n" data-k="width" value="${esc(val(r.width))}" inputmode="decimal" placeholder="—"></td>
      <td style="width:66px"><input class="n" data-k="height" value="${esc(val(r.height))}" inputmode="decimal" placeholder="—"></td>
      <td style="width:110px">${auto ? `<div class="calc auto" data-q title="Calculated from measurements">${fmtNum(round2(qtyOf(r)))}</div>` : `<input class="n" data-k="quantity" value="${esc(val(r.quantity))}" inputmode="decimal">`}</td>
      <td style="width:120px"><input class="n" data-k="rate" value="${esc(val(r.rate))}" inputmode="decimal"></td>
      <td style="width:140px"><div class="calc" data-amt>${fmtNum(round2(qtyOf(r) * num(r.rate)))}</div></td>
      <td style="width:150px;min-width:150px"><input data-k="section" value="${esc(val(r.section))}" placeholder="Room / area" list="boqRooms"></td>
      <td class="rowacts"><button type="button" data-save title="Save this item to the Product List">${icon('star').replace('<svg', '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2"')}</button><button type="button" data-mv="-1" title="Move up">${icon('up').replace('<svg', '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2"')}</button><button type="button" data-mv="1" title="Move down">${icon('down').replace('<svg', '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2"')}</button><button type="button" class="x" data-rm title="Remove row">${icon('x').replace('<svg', '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2"')}</button></td></tr>`;
  }
  function totalsHtml() {
    const total = rows.reduce((s, r) => s + qtyOf(r) * num(r.rate), 0);
    const bySec = {};
    rows.forEach((r) => { const k = (r.section || '').trim() || 'Not assigned'; bySec[k] = (bySec[k] || 0) + qtyOf(r) * num(r.rate); });
    return `<div class="cols even" style="margin:22px 0 0">
      <div><div class="section-title" style="font-size:18px">By room / area</div><table class="tbl">${Object.entries(bySec).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money(round2(v))}</td></tr>`).join('')}</table></div>
      <div class="totals" style="width:auto"><div class="r"><span class="muted">Items</span><span>${rows.filter((r) => r.description).length}</span></div>
      ${(() => { const n = rows.filter((r) => r.description && !qtyOf(r)).length; return n ? `<div class="r"><span style="color:var(--amber)">${n} item${n === 1 ? ' has' : 's have'} no quantity yet</span><span></span></div>` : ''; })()}
      ${p.floor_area ? `<div class="r"><span class="muted">Per ${esc(p.area_unit)} (${fmtNum(p.floor_area)})</span><span>${money(Math.round(total / p.floor_area))}</span></div>` : ''}
      ${p.budget ? `<div class="r"><span class="muted">Client budget</span><span class="${total > p.budget ? 'neg' : 'pos'}">${money(p.budget)}</span></div>` : ''}
      <div class="r grand"><span>BOQ total</span><span>${money(round2(total))}</span></div></div></div>`;
  }
  function render() {
    box.innerHTML = `<div class="card"><div class="hd"><h3>Bill of Quantities</h3><div class="row-gap"><a class="btn sm" href="/api/export/csv/boq">${icon('download')}Export all BOQs</a><button class="btn sm" id="mkq">${icon('docs')}Create quotation from BOQ</button></div></div>
      <div class="bd"><p class="help" style="margin-top:0"><strong class="gold">Type a few letters in Item Name</strong> to pick from your Product List — description, unit and rate fill in, and you can still change the rate for this client. Write the <b>Room / Area</b> on each line (it is printed on the quotation). Enter measurements in feet. <strong class="gold">Quantity = Nos × L × W × H</strong> using only the measurements you fill in — e.g. a ceiling uses L × W, a wall uses L × H, a wardrobe in running feet uses L only. Leave all measurements blank to type the quantity yourself.</p>
      <div class="tablewrap"><table class="sheet doclines" style="min-width:1320px"><thead><tr><th>#</th><th>Item Name</th><th>Description</th><th>Unit</th><th class="num">Nos</th><th class="num">L (ft)</th><th class="num">W (ft)</th><th class="num">H (ft)</th><th class="num">Qty</th><th class="num">Rate ৳</th><th class="num">Amount ৳</th><th>Room / Area</th><th></th></tr></thead>
      <tbody id="boqBody">${rows.map(rowHtml).join('')}</tbody></table></div>
      <datalist id="boqUnits">${['sft', 'rft', 'sqm', 'rm', 'nos', 'set', 'lot', 'kg', 'cft', 'ltr'].map((u) => `<option value="${u}">`).join('')}</datalist>
      ${roomList('boqRooms', rows.map((r) => r.section))}
      <div class="row-gap" style="margin-top:14px"><button class="btn sm gold" id="addList">${icon('list')}Add from Product List</button><button class="btn sm" id="addRow">${icon('plus')}Add row</button><button class="btn sm" id="addSec">${icon('plus')}New room / area</button></div>
      <div id="boqTotals">${totalsHtml()}</div>
      <div class="dirty-bar"><span class="muted" id="dirtyNote" ${DIRTY ? '' : 'hidden'}>Unsaved changes</span><button class="btn gold" id="boqSave" ${DIRTY ? '' : 'disabled'}>Save BOQ</button></div>
      </div></div>`;
    bind();
  }
  function refreshRow(tr, i) {
    const r = rows[i];
    const qCell = tr.children[8];
    const auto = dimsOf(r).length > 0;
    const hasCalc = !!$('[data-q]', qCell);
    if (auto && !hasCalc) qCell.innerHTML = `<div class="calc auto" data-q title="Calculated from measurements"></div>`;
    if (!auto && hasCalc) { r.quantity = ''; qCell.innerHTML = `<input class="n" data-k="quantity" value="" inputmode="decimal">`; }
    if (auto) $('[data-q]', qCell).textContent = fmtNum(round2(qtyOf(r)));
    $('[data-amt]', tr).textContent = fmtNum(round2(qtyOf(r) * num(r.rate)));
    $('#boqTotals').innerHTML = totalsHtml();
  }
  function bind() {
    const body = $('#boqBody');
    body.addEventListener('input', (e) => {
      const inp = e.target.closest('input[data-k], textarea[data-k]'); if (!inp) return;
      const tr = inp.closest('tr'); const i = +tr.dataset.i;
      rows[i][inp.dataset.k] = inp.value;
      if (inp.matches('textarea')) grow(inp);
      if (inp.dataset.k === 'section') rows[i]._secSet = !!inp.value.trim();
      markDirty();
      refreshRow(tr, i);
    });
    body.addEventListener('keydown', (e) => {
      // Enter in the last row adds a new row
      if (e.key === 'Enter' && e.target.matches('input')) {  // (Enter in Description adds a new line of text)
        e.preventDefault();
        const i = +e.target.closest('tr').dataset.i;
        if (i === rows.length - 1) { rows.push({ ...blankBoqRow(rows[i].section, rows[i].unit), _secSet: !!rows[i]._secSet }); markDirty(); render(); focusRow(rows.length - 1); } else focusRow(i + 1, e.target.dataset.k);
      }
    });
    $$('textarea.grow', body).forEach(grow);
    // Type-to-search the Product List in each Item Name cell
    $$('input[data-k=description]', body).forEach((inp) => autocomplete(inp, {
      kind: 'product',
      onPick: (it) => {
        const tr = inp.closest('tr'); const i = +tr.dataset.i; const r = rows[i];
        Object.assign(r, { description: it.name, details: it.description || '', unit: it.unit || r.unit, rate: it.rate });
        for (const k of ['description', 'details', 'unit', 'rate', 'section']) { const f = $(`[data-k=${k}]`, tr); if (f) f.value = r[k] == null ? '' : r[k]; }
        grow($('textarea[data-k=details]', tr));
        markDirty(); refreshRow(tr, i);
        const byArea = /^(sft|sq ?ft|sqm|rft|rm|cft)$/i.test(r.unit || '');
        const next = (byArea && $('input[data-k=length]', tr)) || $('input[data-k=quantity]', tr) || $('input[data-k=nos]', tr);
        if (next) { next.focus(); next.select(); }
      },
    }));
    body.addEventListener('click', async (e) => {
      const tr = e.target.closest('tr'); if (!tr) return;
      const i = +tr.dataset.i;
      if (e.target.closest('[data-save]')) {
        const r = rows[i];
        if (!r.description) return toast('Type the item description first.', true);
        if (await catalogForm('product', { name: r.description, description: r.details, unit: r.unit, rate: r.rate })) toast('Next time, type a few letters to pick it.');
        return;
      }
      if (e.target.closest('[data-rm]')) { rows.splice(i, 1); if (!rows.length) rows.push(blankBoqRow('')); markDirty(); render(); }
      const mv = e.target.closest('[data-mv]');
      if (mv) { const j = i + +mv.dataset.mv; if (j >= 0 && j < rows.length) { [rows[i], rows[j]] = [rows[j], rows[i]]; markDirty(); render(); } }
    });
    $('#addList').onclick = async () => {
      const picked = await pickFromList('product');
      if (!picked) return;
      rows = rows.filter((r) => r.description || num(r.rate));
      const room = (rows[rows.length - 1] || {}).section || '';
      for (const it of picked) rows.push({ ...blankBoqRow(room), description: it.name, details: it.description || '', unit: it.unit, rate: it.rate });
      markDirty(); render();
      toast(`${picked.length} item${picked.length === 1 ? '' : 's'} added — now enter the measurements or quantities.`);
      const first = $(`#boqBody tr[data-i="${rows.length - picked.length}"]`);
      if (first) { const f = $('input[data-k=length]', first) || $('input[data-k=quantity]', first); if (f) f.focus(); }
    };
    $('#addRow').onclick = () => { const last = rows[rows.length - 1] || {}; rows.push({ ...blankBoqRow(last.section, last.unit), _secSet: !!last._secSet }); markDirty(); render(); focusRow(rows.length - 1); };
    $('#addSec').onclick = async () => {
      const r = await modal({ title: 'New room / area', body: fInput('name', 'Room / area', '', { hint: 'For example: Living Room, Dining Room, Kitchen, Master Bedroom', attrs: 'list="roomSugg"' }) + roomList('roomSugg', rows.map((x) => x.section)), okText: 'Add' });
      if (r && r.name.trim()) { rows.push({ ...blankBoqRow(r.name.trim()), _secSet: true }); markDirty(); render(); focusRow(rows.length - 1); }
    };
    $('#boqSave').onclick = save;
    $('#mkq').onclick = async () => {
      if (DIRTY && !(await save())) return;
      if (!p.boq.length && !rows.some((r) => r.description)) return toast('Add some BOQ items first.', true);
      try { const d = await API.post('/api/docs', { type: 'quotation', project_id: p.id, source: 'boq' }); toast(`Quotation ${d.number} created`); go(`#/docs/${d.id}`); } catch (e) { fail(e); }
    };
  }
  function focusRow(i, k = 'description') { const inp = $(`#boqBody tr[data-i="${i}"] input[data-k="${k}"]`) || $(`#boqBody tr[data-i="${i}"] input`); if (inp) inp.focus(); }
  async function save() {
    try {
      const r = await API.put(`/api/projects/${p.id}/boq`, { items: rows });
      DIRTY = null;
      p.boq = r.boq;
      rows = r.boq.length ? r.boq.map((x) => ({ ...x })) : [blankBoqRow('')];
      toast('BOQ saved');
      render();
      $$('.tabs .cnt')[0].textContent = r.boq.length;
      return true;
    } catch (e) { fail(e); return false; }
  }
  render();
}
function blankBoqRow(section = '', unit = '') { return { section, description: '', details: '', unit, nos: 1, length: '', width: '', height: '', quantity: '', rate: '' }; }

// ---------------- payments & expenses ----------------
async function paymentForm(pay = {}, projectId) {
  const projects = projectId ? null : await API.get('/api/projects');
  return modal({
    title: pay.id ? 'Edit payment' : 'Record payment',
    body: `<div class="grid2">
      ${projects ? fSelect('project_id', 'Project', [['', 'Choose a project…'], ...projects.map((x) => [x.id, `${x.name} — ${x.client_name || ''}`])], pay.project_id || '', { req: true, cls: 'span2' }) : `<input type="hidden" name="project_id" value="${projectId}">`}
      ${fInput('date', 'Date received', pay.date || today(), { type: 'date', req: true })}
      ${fInput('amount', 'Amount (৳)', pay.amount || '', { type: 'number', req: true })}
      ${fSelect('type', 'Payment type', META.paymentTypes, pay.type || 'Installment')}
      ${fSelect('method', 'Method', PAY_METHODS, pay.method || 'Bank transfer')}
      ${fInput('reference', 'Reference / cheque no.', pay.reference, { cls: 'span2' })}
      ${fText('notes', 'Notes (printed on the receipt)', pay.notes, 'span2', 2)}
      <label class="chk span2"><input type="checkbox" name="print" ${pref('printReceipt', true) ? 'checked' : ''}> Open the money receipt after saving</label>
    </div>`,
    onOk: async (data) => {
      const print = data.print === 'on';
      setPref('printReceipt', print);
      const tab = print ? pendingTab() : null;
      try {
        const r = pay.id ? await API.put(`/api/payments/${pay.id}`, data) : await API.post('/api/payments', data);
        toast(pay.id ? 'Payment updated' : `Payment of ${money(r.amount)} recorded`);
        if (tab) tab.go(receiptUrl(r.id));
        return r;
      } catch (e) { if (tab) tab.cancel(); throw e; }
    },
  });
}
function paymentsTable(rows, showProject) {
  if (!rows.length) return '<div class="empty"><div class="big">No payments yet</div>Record the advance when the client pays.</div>';
  return `<table class="tbl"><thead><tr><th>Date</th>${showProject ? '<th>Project</th>' : ''}<th>Type</th><th>Method</th><th>Reference</th><th class="num">Amount</th><th></th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr><td>${fmtDate(r.date)}</td>${showProject ? `<td><a href="#/projects/${r.project_id}/payments">${esc(r.project_name)}</a><div class="sub">${esc(r.client_name || '')}</div></td>` : ''}<td><span class="badge ${r.type === 'Advance' ? 's0' : r.type === 'Final' ? 'ok' : 'plain'}">${esc(r.type)}</span></td><td>${esc(r.method)}</td><td>${esc(r.reference) || '<span class="faint">—</span>'}${r.notes ? `<div class="sub">${esc(r.notes)}</div>` : ''}</td><td class="num pos">${money(r.amount)}${r.receipt_no ? `<div class="sub">${esc(r.receipt_no)}</div>` : ''}</td>
    <td class="acts"><a class="btn sm" href="${receiptUrl(r.id)}" target="_blank" title="Money receipt for the client">${icon('print')}Receipt</a><button class="btn sm icon" data-edit="${i}" title="Edit">${icon('edit')}</button><button class="btn sm icon danger" data-del="${i}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}
  </tbody><tfoot><tr><td colspan="${showProject ? 5 : 4}">Total received (${rows.length})</td><td class="num pos">${money(rows.reduce((s, r) => s + r.amount, 0))}</td><td></td></tr></tfoot></table>`;
}
function bindRowActions(container, rows, { edit, del, reload }) {
  container.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'); const dl = e.target.closest('[data-del]');
    try {
      if (ed && await edit(rows()[ed.dataset.edit])) reload();
      if (dl && await del(rows()[dl.dataset.del])) reload();
    } catch (err) { fail(err); }
  });
}
const delPayment = async (r) => { if (!(await confirmBox('Delete payment?', `Delete the ${money(r.amount)} payment from ${fmtDate(r.date)}?`))) return false; await API.del(`/api/payments/${r.id}`); toast('Payment deleted'); return true; };
const delExpense = async (r) => { if (!(await confirmBox('Delete expense?', `Delete “${esc(r.description)}” (${money(r.amount)})?`))) return false; await API.del(`/api/expenses/${r.id}`); toast('Expense deleted'); return true; };

function tabPayments(p, box) {
  const advance = p.payments.filter((x) => x.type === 'Advance').reduce((s, x) => s + x.amount, 0);
  const inst = p.payments.filter((x) => x.type !== 'Advance').reduce((s, x) => s + x.amount, 0);
  box.innerHTML = `<div class="cols" style="grid-template-columns:2fr 1fr">
    <div class="card"><div class="hd"><h3>Payments received</h3><button class="btn gold sm" id="addPay">${icon('plus')}Record payment</button></div><div class="bd flush tablewrap" id="payList">${paymentsTable(p.payments)}</div></div>
    <div class="card"><div class="hd"><h3>Summary</h3></div><div class="bd"><div class="totals" style="width:auto">
      <div class="r"><span class="muted">Contract value</span><span>${money(p.contract_value)}</span></div>
      <div class="r"><span class="muted">Advance</span><span>${money(advance)}</span></div>
      <div class="r"><span class="muted">Installments & final</span><span>${money(inst)}</span></div>
      <div class="r"><span class="muted">Total paid</span><span class="pos">${money(p.received)}</span></div>
      <div class="r grand"><span>Due</span><span>${money(p.due)}</span></div></div>
      ${!p.contract_value ? '<p class="help">Set the contract value (Edit project, or accept a quotation) to see the amount due.</p>' : ''}
    </div></div></div>`;
  $('#addPay').onclick = () => paymentForm({}, p.id).then((r) => r && route());
  bindRowActions($('#payList'), () => p.payments, { edit: (r) => paymentForm(r, p.id), del: delPayment, reload: route });
}
async function viewPayments() {
  const el = page({
    title: 'Payments', crumb: 'Finance',
    actions: `<a class="btn" href="/api/export/csv/payments">${icon('download')}Export CSV</a><button class="btn gold" id="add">${icon('plus')}Record payment</button>`,
    body: `<div class="toolbar"><div class="field" style="flex-direction:row;align-items:center;gap:8px"><label>From</label><input type="date" id="from" style="width:auto"></div><div class="field" style="flex-direction:row;align-items:center;gap:8px"><label>To</label><input type="date" id="to" style="width:auto"></div><button class="btn sm ghost" id="clr">Clear</button></div>
      <div class="card"><div class="bd flush tablewrap" id="list"></div></div>`,
  });
  let rows = [];
  const load = async () => { rows = await API.get(`/api/payments?from=${$('#from').value}&to=${$('#to').value}`); $('#list').innerHTML = paymentsTable(rows, true); };
  $('#from').onchange = $('#to').onchange = () => load().catch(fail);
  $('#clr').onclick = () => { $('#from').value = ''; $('#to').value = ''; load().catch(fail); };
  $('#add').onclick = () => paymentForm().then((r) => r && load());
  bindRowActions($('#list'), () => rows, { edit: (r) => paymentForm(r), del: delPayment, reload: load });
  await load();
}
// ---------------- quotations & invoices ----------------
function docsTable(rows, showProject = true) {
  if (!rows.length) return '<div class="empty"><div class="big">Nothing here yet</div>Create a quotation from a project\'s BOQ, or a new invoice.</div>';
  return `<table class="tbl"><thead><tr><th>Number</th><th>Type</th>${showProject ? '<th>Project / client</th>' : ''}<th>Date</th><th class="num">Total</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map((d) => `<tr class="click" data-did="${d.id}"><td><strong>${esc(d.number)}</strong></td><td>${d.type === 'quotation' ? 'Quotation' : 'Invoice'}</td>${showProject ? `<td>${esc(d.project_name)}<div class="sub">${esc(d.client_name || '')}</div></td>` : ''}<td>${fmtDate(d.date)}</td><td class="num">${money(d.total)}</td><td>${statusBadge(d.status)}</td>
    <td class="acts"><a class="btn sm" href="/print.html?id=${d.id}" target="_blank" data-stop>${icon('print')}PDF</a></td></tr>`).join('')}</tbody></table>`;
}
function bindDocRows(el) {
  el.addEventListener('click', (e) => { if (e.target.closest('[data-stop]')) return; const tr = e.target.closest('tr[data-did]'); if (tr) go(`#/docs/${tr.dataset.did}`); });
}
async function newDocForm(type, projectId) {
  const projects = await API.get('/api/projects');
  if (!projects.length) { toast('Create a project first.', true); return null; }
  let quotes = [];
  return modal({
    title: type === 'quotation' ? 'New quotation' : 'New invoice',
    body: `<div class="grid2">
      ${fSelect('project_id', 'Project', [['', 'Choose a project…'], ...projects.map((x) => [x.id, `${x.name} — ${x.client_name || ''}`])], projectId || '', { req: true, cls: 'span2' })}
      ${fInput('date', 'Date', today(), { type: 'date' })}
      <div class="field" id="srcWrap"></div>
    </div>`,
    okText: 'Create',
    onOpen: (form) => {
      const sel = $('[name=project_id]', form);
      const fill = async () => {
        quotes = sel.value ? await API.get(`/api/docs?type=quotation&project_id=${sel.value}`) : [];
        const opts = type === 'quotation'
          ? [['boq', "Copy items from the project's BOQ"], ['blank', 'Start blank'], ...quotes.map((q) => [`doc:${q.id}`, `Copy ${q.number} (${money(q.total)})`])]
          : [['blank', 'Start blank (e.g. one line for an installment)'], ...quotes.map((q) => [`doc:${q.id}`, `Copy items from ${q.number}`]), ['boq', "Copy items from the project's BOQ"]];
        $('#srcWrap').innerHTML = `<label>Start from</label><select name="source">${opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select>`;
      };
      sel.onchange = () => fill().catch(fail);
      fill().catch(fail);
    },
    onOk: async (data) => {
      if (!data.project_id) throw new Error('Please choose a project');
      const d = await API.post('/api/docs', { ...data, type });
      toast(`${d.number} created`);
      return d;
    },
  });
}
function tabDocs(p, box) {
  box.innerHTML = `<div class="card"><div class="hd"><h3>Quotations & invoices</h3><div class="row-gap"><button class="btn sm" id="nq">${icon('plus')}New quotation</button><button class="btn sm gold" id="ni">${icon('plus')}New invoice</button></div></div><div class="bd flush tablewrap" id="dl">${docsTable(p.docs, false)}</div></div>`;
  $('#nq').onclick = () => newDocForm('quotation', p.id).then((d) => d && go(`#/docs/${d.id}`));
  $('#ni').onclick = () => newDocForm('invoice', p.id).then((d) => d && go(`#/docs/${d.id}`));
  bindDocRows($('#dl'));
}
async function viewDocs() {
  const el = page({
    title: 'Quotations & Invoices', crumb: 'Finance',
    actions: `<button class="btn" id="nq">${icon('plus')}New quotation</button><button class="btn gold" id="ni">${icon('plus')}New invoice</button>`,
    body: `<div class="tabs" id="ft"><a href="#" data-t="" class="on">All</a><a href="#" data-t="quotation">Quotations</a><a href="#" data-t="invoice">Invoices</a></div><div class="card"><div class="bd flush tablewrap" id="list"></div></div>`,
  });
  let type = sessionStorage.getItem('docType') || '';
  const load = async () => {
    sessionStorage.setItem('docType', type);
    $$('#ft a').forEach((a) => a.classList.toggle('on', a.dataset.t === type));
    $('#list').innerHTML = docsTable(await API.get('/api/docs?type=' + type));
  };
  $('#ft').onclick = (e) => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); type = a.dataset.t; load().catch(fail); };
  $('#nq').onclick = () => newDocForm('quotation').then((d) => d && go(`#/docs/${d.id}`));
  $('#ni').onclick = () => newDocForm('invoice').then((d) => d && go(`#/docs/${d.id}`));
  bindDocRows($('#list'));
  await load();
}

async function viewDoc(id) {
  const d = await API.get(`/api/docs/${id}`);
  const isQ = d.type === 'quotation';
  let items = d.items.map((x) => ({ ...x }));
  if (!items.length) items.push({ section: '', description: '', unit: '', quantity: 1, rate: '' });
  const statuses = isQ ? ['Draft', 'Sent', 'Accepted', 'Rejected'] : ['Draft', 'Sent', 'Paid', 'Cancelled'];
  const el = page({
    title: `${isQ ? 'Quotation' : 'Invoice'} ${d.number}`,
    crumb: `<a href="#/docs">Quotations & Invoices</a> · <a href="#/projects/${d.project_id}/docs">${esc(d.project.name)}</a> · ${esc(d.client ? d.client.name : '')}`,
    actions: `${statusBadge(d.status)}<button class="btn danger" id="del">${icon('trash')}Delete</button><button class="btn" id="dup">${icon('plus')}${isQ ? 'Make invoice from this' : 'Duplicate'}</button><button class="btn gold" id="pdf">${icon('print')}PDF / Print</button>`,
    body: `<div class="card"><div class="bd">
      <div class="grid3" style="grid-template-columns:repeat(4,1fr)">
        ${fInput('date', 'Date', d.date, { type: 'date' })}
        ${isQ ? fInput('valid_until', 'Valid until', d.valid_until, { type: 'date' }) : '<div></div>'}
        ${fSelect('status', 'Status', statuses, d.status, { hint: isQ ? 'Choosing <b>Accepted</b> sets the project\'s contract value to this total.' : '' })}
        <div class="field"><label>Client</label><div style="padding:9px 0">${esc(d.client ? d.client.name : '')}${d.client && d.client.company ? ` · <span class="muted">${esc(d.client.company)}</span>` : ''}</div></div>
      </div>
      <hr class="sep">
      <div class="tablewrap"><table class="sheet doclines" style="min-width:1100px"><thead><tr><th>#</th><th>Item Name</th><th>Description</th><th>Unit</th><th class="num">Qty</th><th class="num">Rate ৳</th><th class="num">Amount ৳</th><th>Room / Area</th><th></th></tr></thead><tbody id="ib"></tbody></table></div><div id="docRoomsWrap"></div>
      <div class="row-gap" style="margin-top:12px"><button class="btn sm gold" id="addPL">${icon('list')}Add from Product List</button><button class="btn sm" id="addI">${icon('plus')}Add line</button><span class="help">Type a few letters in Item Name to pick from your Product List — the rate stays editable for this client.</span></div>
      <div class="cols even" style="margin-top:22px">
        <div>${fText('notes', 'Notes printed on the document', d.notes, '', 4)}<p class="help">Terms & conditions and bank details are added from <a href="#/settings">Settings</a>.</p></div>
        <div class="totals" style="width:auto" id="tot"></div>
      </div>
      <div class="dirty-bar"><span class="muted" id="dn" hidden>Unsaved changes</span><button class="btn gold" id="save" disabled>Save</button></div>
    </div></div>`,
  });
  const markDirty = () => { DIRTY = 'doc'; $('#save').disabled = false; $('#dn').hidden = false; };
  const sum = () => items.reduce((s, x) => s + num(x.quantity) * num(x.rate), 0);
  let discount = d.discount;
  const renderTot = () => {
    const sub = sum();
    $('#tot').innerHTML = `<div class="r"><span class="muted">Subtotal</span><span>${money(sub)}</span></div>
      <div class="r"><span class="muted">Discount (on total)</span><input type="text" id="disc" class="n" value="${discount ? fmtNum(discount) : ''}" placeholder="0" inputmode="decimal"></div>
      <div class="r grand"><span>Total</span><span>${money(Math.round((sub - num(discount)) * 100) / 100)}</span></div>
      ${!isQ ? `<div class="r"><span class="muted">Project paid to date</span><span class="pos">${money(d.project.received)}</span></div><div class="r"><span class="muted">Project balance due</span><span>${money(d.project.due)}</span></div>` : ''}`;
    $('#disc').oninput = (e) => { discount = e.target.value; markDirty(); clearTimeout(renderTot.t); renderTot.t = setTimeout(() => { const pos = e.target.selectionStart; renderTot(); const n = $('#disc'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) { /* */ } }, 600); };
  };
  const renderItems = () => {
    $('#ib').innerHTML = items.map((x, i) => `<tr data-i="${i}"><td class="idx">${i + 1}</td>
      <td style="width:260px"><input data-k="description" value="${esc(x.description)}" placeholder="Type to search Product List…"></td>
      <td style="min-width:300px"><textarea data-k="details" rows="1" class="grow" placeholder="Description / specification">${esc(x.details || '')}</textarea></td>
      <td style="width:76px;min-width:76px"><input data-k="unit" value="${esc(x.unit)}"></td>
      <td style="width:100px"><input class="n" data-k="quantity" value="${esc(x.quantity)}" inputmode="decimal"></td>
      <td style="width:130px"><input class="n" data-k="rate" value="${esc(x.rate)}" inputmode="decimal"></td>
      <td style="width:150px"><div class="calc" data-amt>${fmtNum(num(x.quantity) * num(x.rate))}</div></td>
      <td style="width:160px;min-width:160px"><input data-k="section" value="${esc(x.section || '')}" placeholder="Room / area" list="docRooms"></td>
      <td class="rowacts" style="width:40px"><button type="button" class="x" data-rm title="Remove">${icon('x').replace('<svg', '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2"')}</button></td></tr>`).join('');
    $('#docRoomsWrap').innerHTML = roomList('docRooms', items.map((x) => x.section));
    $$('#ib textarea.grow').forEach(grow);
    $$('#ib tr').forEach((tr) => autocomplete($('input[data-k=description]', tr), {
      kind: 'product',
      onPick: (it) => {
        const x = items[+tr.dataset.i];
        Object.assign(x, { description: it.name, details: it.description || '', unit: it.unit || x.unit, rate: it.rate });
        for (const k of ['description', 'details', 'unit', 'rate']) $(`[data-k=${k}]`, tr).value = x[k] == null ? '' : x[k];
        grow($('textarea[data-k=details]', tr));
        $('[data-amt]', tr).textContent = fmtNum(num(x.quantity) * num(x.rate));
        markDirty(); renderTot();
        const q = $('input[data-k=quantity]', tr); q.focus(); q.select();
      },
    }));
  };
  renderItems(); renderTot();
  $('#ib').addEventListener('input', (e) => {
    const inp = e.target.closest('input[data-k], textarea[data-k]'); if (!inp) return;
    const tr = inp.closest('tr'); const x = items[+tr.dataset.i];
    x[inp.dataset.k] = inp.value;
    if (inp.matches('textarea')) grow(inp);
    $('[data-amt]', tr).textContent = fmtNum(num(x.quantity) * num(x.rate));
    markDirty(); renderTot();
  });
  $('#ib').addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { items.splice(+e.target.closest('tr').dataset.i, 1); markDirty(); renderItems(); renderTot(); } });
  $('#addPL').onclick = async () => {
    const picked = await pickFromList('product');
    if (!picked) return;
    items = items.filter((x) => x.description || num(x.rate));
    const room = (items[items.length - 1] || {}).section || '';
    for (const it of picked) items.push({ section: room, description: it.name, details: it.description || '', unit: it.unit, quantity: 1, rate: it.rate });
    markDirty(); renderItems(); renderTot();
    toast(`${picked.length} item${picked.length === 1 ? '' : 's'} added — now set the quantities.`);
  };
  $('#addI').onclick = () => { items.push({ section: items.length ? items[items.length - 1].section || '' : '', description: '', unit: '', quantity: 1, rate: '' }); markDirty(); renderItems(); renderTot(); const r = $$('#ib tr').pop(); $('input[data-k=description]', r).focus(); };
  $$('[name=date],[name=valid_until],[name=status],[name=notes]', el).forEach((f) => f.addEventListener('input', markDirty));
  const save = async () => {
    try {
      const body = { date: $('[name=date]').value, status: $('[name=status]').value, notes: $('[name=notes]').value, discount: num(discount), items };
      if (isQ) body.valid_until = $('[name=valid_until]').value;
      const r = await API.put(`/api/docs/${id}`, body);
      DIRTY = null;
      toast(r.status === 'Accepted' && d.status !== 'Accepted' ? `Saved — project contract value set to ${money(r.total)}` : 'Saved');
      route();
      return true;
    } catch (e) { fail(e); return false; }
  };
  $('#save').onclick = save;
  $('#pdf').onclick = async () => { if (DIRTY && !(await save())) return; window.open(`/print.html?id=${id}`, '_blank'); };
  $('#dup').onclick = async () => {
    if (DIRTY && !(await save())) return;
    try { const n = await API.post('/api/docs', { type: isQ ? 'invoice' : d.type, project_id: d.project_id, source: `doc:${id}` }); toast(`${n.number} created`); go(`#/docs/${n.id}`); } catch (e) { fail(e); }
  };
  $('#del').onclick = async () => {
    if (!(await confirmBox(`Delete ${d.number}?`, 'This removes the document. Payments are not affected.'))) return;
    try { await API.del(`/api/docs/${id}`); DIRTY = null; toast('Deleted'); go(`#/projects/${d.project_id}/docs`); } catch (e) { fail(e); }
  };
}

// ---------------- files ----------------
function tabFiles(p, box) {
  let filter = sessionStorage.getItem('fileCat') || '';
  const isImg = (f) => /^image\//.test(f.mime);
  const render = () => {
    const list = p.files.filter((f) => !filter || f.category === filter);
    box.innerHTML = `<div class="drop" id="drop">${icon('upload').replace('<svg', '<svg width="28" height="28" stroke="currentColor" fill="none" stroke-width="1.5"')}<div style="margin:8px 0 12px">Drag drawings, 3D renders, photos or documents here — or</div>
      <div class="row-gap" style="justify-content:center"><select id="cat" style="width:auto">${META.fileCategories.map((c) => `<option ${c === (filter || 'Drawing') ? 'selected' : ''}>${c}</option>`).join('')}</select><label class="btn gold" style="cursor:pointer">${icon('upload')}Choose files<input type="file" id="fi" multiple hidden></label></div>
      <div class="help" id="upState" style="margin-top:10px">Files are copied into VOID Studio's own folder, so moving the originals won't break anything.</div></div>
      <div class="tabs" id="fc"><a href="#" data-c="" class="${!filter ? 'on' : ''}">All<span class="cnt">${p.files.length}</span></a>${META.fileCategories.map((c) => `<a href="#" data-c="${esc(c)}" class="${filter === c ? 'on' : ''}">${esc(c)}<span class="cnt">${p.files.filter((f) => f.category === c).length}</span></a>`).join('')}</div>
      ${list.length ? `<div class="files">${list.map((f) => `<div class="file"><div class="thumb" data-open="${f.id}">${isImg(f) ? `<img src="/api/files/${f.id}" loading="lazy" alt="">` : `<span class="ext">${esc((f.original_name.split('.').pop() || 'FILE').toUpperCase().slice(0, 4))}</span>`}</div>
        <div class="meta"><div class="nm">${esc(f.original_name)}</div><div class="faint" style="font-size:12px">${esc(f.category)} · ${fileSize(f.size)} · ${fmtDate(f.uploaded_at)}</div>${f.notes ? `<div class="muted" style="font-size:12px">${esc(f.notes)}</div>` : ''}</div>
        <div class="bar"><a class="btn sm icon" href="/api/files/${f.id}" target="_blank" title="Open">${icon('open')}</a><a class="btn sm icon" href="/api/files/${f.id}?download=1" title="Download">${icon('download')}</a><button class="btn sm icon" data-fedit="${f.id}" title="Edit">${icon('edit')}</button><button class="btn sm icon danger" data-fdel="${f.id}" title="Delete">${icon('trash')}</button></div></div>`).join('')}</div>`
        : '<div class="empty">No files in this category yet.</div>'}`;
    bind();
  };
  const upload = async (fileList) => {
    const files = Array.from(fileList); if (!files.length) return;
    const cat = $('#cat').value;
    let ok = 0;
    for (const [i, f] of files.entries()) {
      $('#upState').textContent = `Uploading ${i + 1} of ${files.length}: ${f.name}…`;
      try {
        if (META.cloudFiles) {
          const up = await cloudUpload(f, 'files');
          p.files.unshift(await API.post(`/api/projects/${p.id}/files-register`, { pathname: up.pathname, name: f.name, category: cat, contentType: f.type }));
        } else {
          p.files.unshift(await API.raw(`/api/projects/${p.id}/files?name=${encodeURIComponent(f.name)}&category=${encodeURIComponent(cat)}`, f));
        }
        ok++;
      } catch (e) { fail(new Error(`${f.name}: ${e.message}`)); }
    }
    if (ok) toast(`${ok} file${ok === 1 ? '' : 's'} uploaded`);
    $$('.tabs .cnt')[$$('.tabs .cnt').length >= 5 ? 4 : 0].textContent = p.files.length;
    render();
  };
  const bind = () => {
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => upload(e.dataTransfer.files));
    $('#fi').onchange = (e) => upload(e.target.files);
    $('#fc').onclick = (e) => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); filter = a.dataset.c; sessionStorage.setItem('fileCat', filter); render(); };
    box.querySelectorAll('[data-open]').forEach((t) => t.onclick = () => window.open(`/api/files/${t.dataset.open}`, '_blank'));
    box.querySelectorAll('[data-fdel]').forEach((b) => b.onclick = async () => {
      const f = p.files.find((x) => x.id === +b.dataset.fdel);
      if (!(await confirmBox('Delete file?', `Delete <strong>${esc(f.original_name)}</strong>? It will remain in older backups.`))) return;
      try { await API.del(`/api/files/${f.id}`); p.files = p.files.filter((x) => x.id !== f.id); toast('File deleted'); render(); } catch (e) { fail(e); }
    });
    box.querySelectorAll('[data-fedit]').forEach((b) => b.onclick = async () => {
      const f = p.files.find((x) => x.id === +b.dataset.fedit);
      const r = await modal({ title: 'Edit file', body: `<div class="grid2">${fSelect('category', 'Category', META.fileCategories, f.category)}<div></div>${fText('notes', 'Notes', f.notes)}</div>`, onOk: (data) => API.put(`/api/files/${f.id}`, data) });
      if (r) { Object.assign(f, r); render(); }
    });
  };
  render();
}

// ======================================================================
// Settings, export/import, backups
// ======================================================================
async function viewSettings() {
  const [s, b, meta] = await Promise.all([API.get('/api/settings'), API.get('/api/backups'), API.get('/api/meta')]);
  const el = page({
    title: 'Settings & Backup', crumb: 'System',
    body: `
    <div class="cols even">
      <div class="card"><div class="hd"><h3>Company details</h3></div><div class="bd"><form id="sf"><div class="grid2">
        ${fInput('company_name', 'Company name', s.company_name, { cls: 'span2' })}
        ${fInput('tagline', 'Tagline', s.tagline, { cls: 'span2' })}
        ${fText('address', 'Address', s.address, 'span2', 2)}
        ${fInput('phone', 'Phone', s.phone)}${fInput('email', 'Email', s.email)}
        ${fInput('website', 'Website', s.website, { cls: 'span2' })}
      </div></form>
      <hr class="sep"><div class="row-gap" style="align-items:flex-start"><div class="logo-preview"><img src="/api/logo?t=${encodeURIComponent(s.logo || '0')}" alt="Logo"></div>
      <div><div style="font-weight:600;margin-bottom:4px">Company logo</div><p class="help" style="margin:0 0 10px">PNG or SVG with a transparent background works best. Shown in the sidebar and on every quotation and invoice.</p>
      <div class="row-gap"><label class="btn sm" style="cursor:pointer">${icon('upload')}Upload logo<input type="file" id="logo" accept=".png,.jpg,.jpeg,.svg,.webp" hidden></label>${s.logo ? '<button class="btn sm ghost" id="rmLogo">Use default</button>' : ''}</div></div></div>
      <hr class="sep"><div class="row-gap" style="align-items:flex-start"><div class="logo-preview sig-preview">${s.signature ? `<img src="/api/signature?t=${encodeURIComponent(s.signature)}" alt="Signature">` : '<span class="faint" style="font-size:12px;text-align:center">No signature yet</span>'}</div>
      <div style="flex:1;min-width:240px"><div style="font-weight:600;margin-bottom:4px">Signature &amp; seal</div><p class="help" style="margin:0 0 10px">Printed above the <b>“For ${esc(s.company_name)}”</b> line on quotations, invoices, money receipts and payment vouchers. Upload a photo or scan (JPG/PNG) — the white background is removed and the empty edges trimmed automatically.</p>
      <div class="row-gap"><label class="btn sm" style="cursor:pointer">${icon('upload')}${s.signature ? 'Replace' : 'Upload'} signature<input type="file" id="sig" accept=".png,.jpg,.jpeg,.webp" hidden></label>${s.signature ? '<button class="btn sm ghost danger" id="rmSig">Remove</button>' : ''}
      ${s.signature ? `<label class="chk"><input type="checkbox" id="sigOn" ${s.print_signature !== '0' ? 'checked' : ''}> Print it on PDFs</label>` : ''}</div></div></div>
      </div></div>
      <div class="card"><div class="hd"><h3>Quotations & invoices</h3></div><div class="bd"><form id="df"><div class="grid2">
        ${fInput('doc_prefix', 'Number prefix', s.doc_prefix, { hint: `Numbers look like ${esc(s.doc_prefix || 'VIS')}-Q-2026-001 and ${esc(s.doc_prefix || 'VIS')}-INV-2026-001` })}
        ${fInput('quotation_validity_days', 'Quotation valid for (days)', s.quotation_validity_days, { type: 'number' })}
        ${fText('terms', 'Terms & conditions', s.terms, 'span2', 6)}
        ${fText('bank_details', 'Bank details for payment', s.bank_details, 'span2', 4)}
      </div></form></div></div>
    </div>
    <div style="display:flex;justify-content:flex-end;margin:-4px 0 26px"><button class="btn gold" id="saveS">Save settings</button></div>

    <div class="cols even">
      <div class="card"><div class="hd"><h3>Backups</h3><button class="btn gold sm" id="bk">${icon('download')}Back up now</button></div><div class="bd">
        ${meta.cloud
          ? `<p class="help" style="margin-top:0">A backup of all records is made automatically every night and kept in your private cloud storage (the last ${esc(s.backup_keep || 14)} are kept). Drawings and files stay safely in cloud storage and are not copied into each backup. <strong class="gold">Tip:</strong> download a backup once a week and keep it on your computer or Google Drive.</p>`
          : `<p class="help" style="margin-top:0">A full backup (database + all uploaded files) is made automatically every day you open VOID Studio and every 6 hours while it runs. The last ${esc(s.backup_keep || 30)} automatic backups are kept. <strong class="gold">Tip:</strong> download a backup to a USB drive or Google Drive once a week.</p>
        <p class="help">Backup folder: <code>${esc(b.folder)}</code></p>`}
        <div class="tablewrap" style="max-height:300px;overflow-y:auto;border:1px solid var(--line);border-radius:8px"><table class="tbl" id="bl"><thead><tr><th>Backup</th><th class="num">Size</th><th></th></tr></thead><tbody>
        ${b.backups.map((x) => `<tr><td>${esc(x.name.replace('void-backup_', '').replace('.zip', '').replace(/_/g, ' '))}</td><td class="num">${fileSize(x.size)}</td><td class="acts"><a class="btn sm" href="/api/backups/${encodeURIComponent(x.name)}">${icon('download')}</a><button class="btn sm" data-restore="${esc(x.name)}">Restore</button></td></tr>`).join('') || '<tr><td colspan="3" class="faint">No backups yet</td></tr>'}
        </tbody></table></div>
        <div class="row-gap" style="margin-top:14px"><label class="btn sm" style="cursor:pointer">${icon('upload')}Restore from a backup file…<input type="file" id="rf" accept=".zip,.db" hidden></label><span class="help">Use this to move data from a Mac to a Windows PC or the other way round.</span></div>
      </div></div>
      <div class="card"><div class="hd"><h3>Export & import</h3></div><div class="bd">
        <div style="font-weight:600;margin-bottom:6px">Export</div>
        <div class="row-gap"><a class="btn gold sm" href="/api/export/xlsx">${icon('download')}Everything as Excel (.xlsx)</a></div>
        <div class="row-gap" style="margin-top:10px">${['clients', 'projects', 'payments', 'expenses', 'boq', 'documents'].map((t) => `<a class="btn sm" href="/api/export/csv/${t}">${t[0].toUpperCase() + t.slice(1)} CSV</a>`).join('')}</div>
        <hr class="sep">
        <div style="font-weight:600;margin-bottom:6px">Import from CSV</div>
        <p class="help" style="margin-top:0">Tip: export the same list first and use it as your template. Rows with an existing <b>id</b> are updated; rows without an id are added. In Excel use <i>File → Save As → CSV UTF-8</i>.</p>
        <div class="row-gap"><select id="it" style="width:auto">${['clients', 'projects', 'payments', 'expenses'].map((t) => `<option value="${t}">${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select><label class="btn sm" style="cursor:pointer">${icon('upload')}Choose CSV file<input type="file" id="ic" accept=".csv,text/csv" hidden></label></div>
      </div></div>
    </div>

    <div class="card" style="margin-top:18px;border-color:rgba(224,122,106,.35)"><div class="hd"><h3>Start fresh</h3></div><div class="bd">
      ${meta.sampleData ? '<p style="margin-top:0"><strong class="gold">Sample data is loaded.</strong> When you have finished trying the software, clear it to start entering your real clients.</p>' : ''}
      <div class="row-gap" style="margin-bottom:14px"><button class="btn" id="health">Run system check</button><span class="help">Checks that the database${meta.cloud ? ', cloud file storage and uploads' : ' and file storage'} are working.</span></div>
      <div id="healthOut"></div>
      <div class="row-gap"><button class="btn danger" id="erase">${icon('trash')}Clear all data…</button><button class="btn" id="sample">Load sample data</button><span class="help">Clearing makes a backup first, so it can be undone with Restore.</span></div>
      ${meta.cloud ? '' : `<p class="help">Data folder on this computer: <code>${esc(meta.dataDir)}</code></p>`}
    </div></div>`,
  });
  $('#saveS').onclick = async () => {
    try {
      const data = { ...Object.fromEntries(new FormData($('#sf')).entries()), ...Object.fromEntries(new FormData($('#df')).entries()) };
      SETTINGS = await API.put('/api/settings', data); applyBrand(); toast('Settings saved');
    } catch (e) { fail(e); }
  };
  $('#logo').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      if (META.cloudFiles) {
        const up = await cloudUpload(f, 'files');
        SETTINGS = await API.post('/api/settings/logo-register', { pathname: up.pathname });
      } else SETTINGS = await API.raw('/api/settings/logo?name=' + encodeURIComponent(f.name), f);
      applyBrand(); toast('Logo updated'); route();
    } catch (err) { fail(err); }
  };
  if ($('#rmLogo')) $('#rmLogo').onclick = async () => { SETTINGS = await API.del('/api/settings/logo'); applyBrand(); route(); };
  $('#sig').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const png = await cleanSignature(f);
      if (META.cloudFiles) {
        const up = await cloudUpload(png, 'files');
        SETTINGS = await API.post('/api/settings/signature-register', { pathname: up.pathname });
      } else SETTINGS = await API.raw('/api/settings/signature?name=signature.png', png);
      if (SETTINGS.print_signature === '0') SETTINGS = await API.put('/api/settings', { print_signature: '1' });
      toast('Signature & seal saved — it now appears on every PDF.'); route();
    } catch (err) { fail(err); }
  };
  if ($('#rmSig')) $('#rmSig').onclick = async () => {
    if (!(await confirmBox('Remove signature?', 'The signature & seal will no longer be printed on documents.', 'Remove'))) return;
    try { SETTINGS = await API.del('/api/settings/signature'); route(); } catch (e) { fail(e); }
  };
  if ($('#sigOn')) $('#sigOn').onchange = async (e) => {
    try { SETTINGS = await API.put('/api/settings', { print_signature: e.target.checked ? '1' : '0' }); toast(e.target.checked ? 'Signature will be printed on PDFs' : 'Signature will not be printed'); } catch (err) { fail(err); }
  };
  $('#bk').onclick = async () => { try { const r = await API.post('/api/backups'); toast('Backup created: ' + r.name); route(); } catch (e) { fail(e); } };
  const afterRestore = async (r) => { toast('Restore complete. A copy of the previous data was saved as ' + r.safetyBackup); SETTINGS = await API.get('/api/settings'); applyBrand(); go('#/dashboard'); };
  $$('[data-restore]', el).forEach((btn) => btn.onclick = async () => {
    if (!(await confirmBox('Restore this backup?', `All current data will be replaced with the backup from <strong>${esc(btn.dataset.restore)}</strong>. Your current data is backed up first, so nothing is lost.`, 'Restore', false))) return;
    try { afterRestore(await API.post(`/api/backups/${encodeURIComponent(btn.dataset.restore)}/restore`)); } catch (e) { fail(e); }
  });
  $('#rf').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (!(await confirmBox('Restore from file?', `Replace all current data with <strong>${esc(f.name)}</strong>? Your current data is backed up first.`, 'Restore', false))) { e.target.value = ''; return; }
    try {
      toast('Restoring… this can take a minute for a large backup.');
      if (META.cloudFiles) {
        const up = await cloudUpload(f, 'restore');
        afterRestore(await API.post('/api/restore-blob', { pathname: up.pathname }));
      } else afterRestore(await API.raw('/api/restore-upload', f));
    } catch (err) { fail(err); }
    e.target.value = '';
  };
  $('#ic').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const t = $('#it').value;
    try { const r = await API.raw(`/api/import/csv/${t}`, f); toast(`Import finished: ${r.added} added, ${r.updated} updated.`); } catch (err) { fail(err); }
    e.target.value = '';
  };
  $('#health').onclick = async () => {
    const out = $('#healthOut');
    out.innerHTML = '<p class="help">Checking…</p>';
    try {
      const r = await API.get('/api/health');
      out.innerHTML = `<table class="tbl" style="margin-bottom:16px">${r.checks.map((c) => `<tr><td>${c.ok ? '<span class="pos">✓</span>' : '<span class="neg">✕</span>'} ${esc(c.name)}</td><td class="${c.ok ? 'muted' : 'neg'}">${esc(c.detail)}</td><td class="num faint">${c.ms} ms</td></tr>`).join('')}</table>`;
      toast(r.ok ? 'Everything is working.' : 'Some checks failed — see the list.', !r.ok);
    } catch (e) { out.innerHTML = ''; fail(e); }
  };
  $('#erase').onclick = async () => {
    const r = await modal({
      title: 'Clear all data?', danger: true, okText: 'Clear everything',
      body: `<p style="margin-top:0">This deletes <strong>all clients, projects, BOQs, payments, expenses, quotations, invoices and files</strong>. Company settings and logo are kept.</p><p class="help">A backup is made first — you can bring everything back with Restore.</p><label class="chk" style="margin-bottom:14px"><input type="checkbox" name="lists" ${meta.sampleData ? 'checked' : ''}> Also clear the Product List, Purchase List and Vendors</label>${fInput('confirm', 'Type ERASE to confirm', '')}`,
      onOk: (data) => { if (data.confirm !== 'ERASE') throw new Error('Type ERASE in capital letters to confirm.'); dropListCache('product', 'purchase', 'vendors'); return API.post('/api/erase-all', { confirm: data.confirm, lists: data.lists === 'on' }); },
    });
    if (r) { toast('All data cleared. You can now enter your real clients.'); go('#/dashboard'); }
  };
  $('#sample').onclick = async () => { try { await API.post('/api/load-sample'); toast('Sample data loaded'); go('#/dashboard'); } catch (e) { fail(e); } };
}

// ======================================================================
// Start
// ======================================================================
(async function init() {
  try {
    [META, SETTINGS] = await Promise.all([API.get('/api/meta'), API.get('/api/settings')]);
    const foot = $('.side-foot');
    if (foot) foot.innerHTML = `<span class="dot"></span>${META.cloud ? 'Saved in the cloud' : 'Saved on this computer'}${META.login ? ' · <button class="linkbtn" id="logout">Sign out</button>' : ''}`;
    const lo = $('#logout');
    if (lo) lo.onclick = async () => { await API.post('/api/logout'); location.href = '/login.html'; };
    applyBrand();
  } catch (e) { fail(e); }
  route();
})();
