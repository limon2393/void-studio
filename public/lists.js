/* VOID Studio Manager — Product List, Purchase List, Vendors, type-to-search and purchase expenses.
   Loaded before app.js; uses the helpers defined there ($, esc, API, modal, money …) at call time. */
'use strict';

// ---------------- list cache ----------------
const LISTS = { product: null, purchase: null, vendors: null };
async function loadList(kind, force) {
  if (!LISTS[kind] || force) {
    LISTS[kind] = kind === 'vendors' ? await API.get('/api/vendors') : (await API.get('/api/catalog?kind=' + kind)).items;
  }
  return LISTS[kind];
}
function dropListCache(...kinds) { for (const k of kinds) LISTS[k] = null; }

const LIST_NAMES = { product: 'Product List', purchase: 'Purchase List', vendors: 'Vendors' };
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function hl(text, words) {
  let s = esc(text);
  const ws = words.filter((w) => w.length >= 2 && !/[&<>"';]/.test(w));
  if (ws.length) s = s.replace(new RegExp('(' + ws.map(reEsc).join('|') + ')', 'ig'), '<mark>$1</mark>');
  return s;
}

// All typed words must appear somewhere; items whose name starts with the text come first.
function searchItems(items, query, fields) {
  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice();
  const out = [];
  for (const it of items) {
    const name = String(it.name || '').toLowerCase();
    const hay = fields.map((f) => it[f] || '').join(' ').toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const score = name.startsWith(q) ? 0 : name.startsWith(words[0]) ? 1 : words.every((w) => name.includes(w)) ? 2 : 3;
    out.push([score, it]);
  }
  return out.sort((a, b) => a[0] - b[0] || String(a[1].name).localeCompare(String(b[1].name))).map((x) => x[1]);
}

const RENDER = {
  product: (it, w) => `<div class="ac-row"><div class="ac-main"><div class="t">${hl(it.name, w)}</div>${it.description ? `<div class="d">${hl(it.description, w)}</div>` : ''}<div class="s">${esc(it.code)}${it.category ? ' · ' + hl(it.category, w) : ''}</div></div><div class="ac-price">${money(it.rate)}<span>/ ${esc(it.unit || 'unit')}</span></div></div>`,
  purchase: (it, w) => `<div class="ac-row"><div class="ac-main"><div class="t">${hl(it.name, w)}</div>${it.description ? `<div class="d">${hl(it.description, w)}</div>` : ''}<div class="s">${esc(it.code)}${it.category ? ' · ' + hl(it.category, w) : ''}${it.last_rate != null ? ` · last paid ${money(it.last_rate)}${it.last_vendor ? ' to ' + esc(it.last_vendor) : ''}` : ''}</div></div><div class="ac-price">${money(it.rate)}<span>/ ${esc(it.unit || 'unit')}</span></div></div>`,
  vendors: (v, w) => `<div class="ac-row"><div class="ac-main"><div class="t">${hl(v.name, w)}</div><div class="s">${[v.contact_person, v.phone].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</div></div><div><span class="badge plain vt-${esc(v.type)}">${hl(v.type, w)}</span></div></div>`,
};
const SEARCH_FIELDS = { product: ['name', 'code', 'description', 'category'], purchase: ['name', 'code', 'description', 'category'], vendors: ['name', 'type', 'contact_person', 'phone'] };

// Type-to-search dropdown attached to an input.
function autocomplete(input, { kind, onPick, showAll = false, emptyText }) {
  let box = null; let items = []; let active = -1; let words = [];
  const close = () => { if (box) { box.remove(); box = null; } active = -1; window.removeEventListener('scroll', onScroll, true); };
  const onScroll = (e) => { if (box && !box.contains(e.target)) close(); };
  const position = () => {
    const r = input.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - Math.max(r.width, 420) - 8)) + 'px';
    box.style.width = Math.max(r.width, 420) + 'px';
    box.style.top = (r.bottom + 4) + 'px';
    const h = box.offsetHeight;
    if (r.bottom + h + 8 > innerHeight && r.top - h - 4 > 0) box.style.top = (r.top - h - 4) + 'px';
  };
  const highlight = () => { if (!box) return; $$('.ac-i', box).forEach((el, i) => el.classList.toggle('on', i === active)); const on = $('.ac-i.on', box); if (on) on.scrollIntoView({ block: 'nearest' }); };
  const open = async () => {
    const q = input.value.trim();
    if (!q && !showAll) return close();
    const all = await loadList(kind);
    if (document.activeElement !== input) return;
    words = q.toLowerCase().split(/\s+/).filter(Boolean);
    items = searchItems(all, q, SEARCH_FIELDS[kind]);
    // Showing the whole vendor list: group by type (Supplier, Labour, Contractor …)
    if (kind === 'vendors' && !q) items.sort((a, b) => META.vendorTypes.indexOf(a.type) - META.vendorTypes.indexOf(b.type) || a.name.localeCompare(b.name));
    items = items.slice(0, showAll && !q ? 200 : 12);
    active = q && items.length ? 0 : -1;
    if (!box) {
      box = document.createElement('div');
      box.className = 'ac';
      document.body.appendChild(box);
      box.addEventListener('mousedown', (e) => { e.preventDefault(); const el = e.target.closest('[data-i]'); if (el) pick(+el.dataset.i); });
      window.addEventListener('scroll', onScroll, true);
    }
    box.innerHTML = items.length
      ? items.map((it, i) => `<div class="ac-i ${i === active ? 'on' : ''}" data-i="${i}">${RENDER[kind](it, words)}</div>`).join('') + `<div class="ac-foot">↑ ↓ to move · Enter to choose · Esc to close</div>`
      : `<div class="ac-empty">${all.length ? (emptyText || `Not in your ${LIST_NAMES[kind]} — it will be used as typed.`) : `Your ${LIST_NAMES[kind]} is empty. Add items under <b>Lists</b> in the menu.`}</div>`;
    position();
  };
  const pick = (i) => { const it = items[i]; close(); if (it) onPick(it); };
  input.setAttribute('autocomplete', 'off');
  input.addEventListener('input', () => open().catch(fail));
  input.addEventListener('focus', () => { if (showAll) open().catch(fail); });
  input.addEventListener('keydown', (e) => {
    if (!box) { if (e.key === 'ArrowDown') { e.preventDefault(); open().catch(fail); } return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; highlight(); }
    } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); e.stopPropagation(); pick(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
}

// ---------------- pick several items at once ----------------
async function pickFromList(kind) {
  const all = await loadList(kind, true);
  if (!all.length) { toast(`Your ${LIST_NAMES[kind]} is empty. Add or upload items under Lists → ${LIST_NAMES[kind]}.`, true); return null; }
  const cats = [...new Set(all.map((x) => x.category).filter(Boolean))].sort();
  const chosen = new Set();
  return modal({
    title: `Add from ${LIST_NAMES[kind]}`, wide: true, okText: 'Add selected',
    body: `<div class="toolbar" style="margin-bottom:12px"><div class="search" style="flex:1">${icon('search')}<input type="search" id="pkq" placeholder="Type to filter, e.g. gypsum, wardrobe, paint…"></div>
      <select id="pkc"><option value="">All categories</option>${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select><span class="gold" id="pkn">0 selected</span></div>
      <div class="picklist" id="pkl"></div>`,
    onOpen: (form) => {
      const q = $('#pkq', form); const c = $('#pkc', form);
      const render = () => {
        const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
        const list = searchItems(all, q.value, SEARCH_FIELDS[kind]).filter((x) => !c.value || x.category === c.value);
        $('#pkl', form).innerHTML = list.length ? list.map((it) => `<label class="pk ${chosen.has(it.id) ? 'on' : ''}"><input type="checkbox" value="${it.id}" ${chosen.has(it.id) ? 'checked' : ''}>
          <div class="ac-main"><div class="t">${hl(it.name, words)}</div>${it.description ? `<div class="d">${hl(it.description, words)}</div>` : ''}<div class="s">${esc(it.category || '')}</div></div>
          <div class="ac-price">${money(it.rate)}<span>/ ${esc(it.unit || 'unit')}</span></div></label>`).join('') : '<div class="empty">No matching items</div>';
      };
      q.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
      q.addEventListener('input', render); c.addEventListener('change', render);
      $('#pkl', form).addEventListener('change', (e) => {
        const cb = e.target.closest('input[type=checkbox]'); if (!cb) return;
        const id = +cb.value; if (cb.checked) chosen.add(id); else chosen.delete(id);
        cb.closest('.pk').classList.toggle('on', cb.checked);
        $('#pkn', form).textContent = `${chosen.size} selected`;
      });
      render();
    },
    onOk: () => { if (!chosen.size) throw new Error('Tick at least one item'); return all.filter((x) => chosen.has(x.id)); },
  });
}

// ---------------- forms ----------------
async function catalogForm(kind, it = {}) {
  const cats = (await loadList(kind)).map((x) => x.category).filter(Boolean);
  const unitLabel = kind === 'purchase' ? 'UOM' : 'Unit';
  return modal({
    title: it.id ? `Edit item — ${LIST_NAMES[kind]}` : `Add to ${LIST_NAMES[kind]}`,
    body: `<div class="grid2">
      ${fInput('name', 'Item name', it.name, { req: true, cls: 'span2' })}
      ${fText('description', kind === 'product' ? 'Description / specification (printed on quotation)' : 'Description (optional)', it.description, 'span2', 2)}
      ${fInput('category', kind === 'product' ? 'Category / BOQ section' : 'Category', it.category, { attrs: 'list="catOpts"' })}
      ${fInput('code', 'Code', it.code, { hint: 'Leave blank to number automatically' })}
      ${fInput('unit', unitLabel, it.unit, { attrs: 'list="unitOpts"' })}
      ${fInput('rate', kind === 'purchase' ? 'Unit price (৳)' : 'Rate (৳)', it.rate || '', { type: 'number' })}
      <datalist id="catOpts">${[...new Set(cats)].sort().map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
      <datalist id="unitOpts">${['sft', 'rft', 'sqm', 'rm', 'nos', 'pcs', 'set', 'lot', 'sheet', 'bag', 'box', 'roll', 'kg', 'ltr', 'cft', 'day', 'trip', 'month'].map((u) => `<option value="${u}">`).join('')}</datalist>
    </div>`,
    onOk: async (data) => {
      const r = it.id ? await API.put(`/api/catalog/${it.id}`, data) : await API.post('/api/catalog', { ...data, kind });
      dropListCache(kind);
      toast(it.id ? 'Item updated' : `Added to ${LIST_NAMES[kind]}`);
      return r;
    },
  });
}
function vendorForm(v = {}) {
  return modal({
    title: v.id ? 'Edit vendor' : 'Add vendor',
    body: `<div class="grid2">
      ${fInput('name', 'Vendor / supplier name', v.name, { req: true, cls: 'span2' })}
      ${fSelect('type', 'Type', META.vendorTypes, v.type || 'Supplier', { hint: 'Labour = carpenters, painters, masons and other work teams' })}
      ${fInput('contact_person', 'Contact person', v.contact_person)}
      ${fInput('phone', 'Phone', v.phone, { type: 'tel' })}
      ${fInput('address', 'Address', v.address)}
      ${fText('notes', 'Notes', v.notes, 'span2', 2)}
    </div>`,
    onOk: async (data) => {
      const r = v.id ? await API.put(`/api/vendors/${v.id}`, data) : await API.post('/api/vendors', data);
      dropListCache('vendors');
      toast(v.id ? 'Vendor updated' : 'Vendor added');
      return r;
    },
  });
}

// Bulk upload dialog (Excel or CSV)
function uploadDialog(kind) {
  const isV = kind === 'vendors';
  const tpl = isV ? '/api/vendors-template' : `/api/catalog-template?kind=${kind}`;
  const cols = isV
    ? '<b>Name</b> (required), Type (Supplier, Labour, Contractor, Transport, Service, Other), Contact Person, Phone, Address, Notes'
    : `<b>Item Name</b> (required), Code, Description, Category, ${kind === 'purchase' ? 'UOM, Unit Price' : 'Unit, Rate'}`;
  let file = null;
  return modal({
    title: `Upload ${LIST_NAMES[kind]}`, okText: 'Upload',
    body: `<p style="margin-top:0">Upload an <b>Excel (.xlsx)</b> or <b>CSV</b> file. The first row must contain column headings:</p>
      <p class="help" style="margin:0 0 12px">${cols}</p>
      <ul class="help" style="margin:0 0 16px;padding-left:18px">
        <li>Headings don't need to match exactly — "Item", "UOM", "Price", "Unit Price (BDT)" are all understood.</li>
        <li>Rows that match an item already in the list (same code or same name) are <b>updated</b>, so you can upload a new price list any time.</li>
        <li>New names are <b>added</b>. Nothing is deleted.</li>
      </ul>
      <div class="row-gap"><a class="btn sm" href="${tpl}">${icon('download')}Download template</a><label class="btn sm gold" style="cursor:pointer">${icon('upload')}Choose file<input type="file" id="upf" accept=".xlsx,.csv,text/csv" hidden></label><span id="upn" class="muted">No file chosen</span></div>`,
    onOpen: (form) => { $('#upf', form).onchange = (e) => { file = e.target.files[0] || null; $('#upn', form).textContent = file ? file.name : 'No file chosen'; }; },
    onOk: async () => {
      if (!file) throw new Error('Choose a file first');
      const r = await API.raw(isV ? '/api/vendors-import' : `/api/catalog-import?kind=${kind}`, file);
      dropListCache(kind);
      toast(`Upload finished: ${r.added} added, ${r.updated} updated.`);
      return r;
    },
  });
}

// ---------------- Product List / Purchase List pages ----------------
async function viewCatalog(kind) {
  const isP = kind === 'purchase';
  const el = page({
    title: LIST_NAMES[kind], crumb: 'Lists',
    actions: `<button class="btn" id="up">${icon('upload')}Upload Excel / CSV</button><a class="btn" href="/api/catalog-export?kind=${kind}">${icon('download')}Export</a><button class="btn gold" id="add">${icon('plus')}Add item</button>`,
    body: `<p class="help" style="margin-top:-6px">${isP
      ? 'Materials, labour and other things you buy. When you add an expense, type a few letters of the item name and its UOM and price fill in automatically — you can still change the price.'
      : 'Your standard items and rates. In a BOQ or quotation, type a few letters of the item name and its description, unit and rate fill in automatically — you can still change the rate for each client.'}</p>
      <div class="toolbar"><div class="search">${icon('search')}<input type="search" id="q" placeholder="Search item, code, description…"></div><select id="cat"><option value="">All categories</option></select><div class="spacer"></div><span class="muted" id="cnt"></span><button class="btn sm ghost danger" id="clr">Clear list…</button></div>
      <div class="card"><div class="bd flush tablewrap" id="list"></div></div>`,
  });
  const q = $('#q'); const cat = $('#cat');
  q.value = sessionStorage.getItem('catQ' + kind) || '';
  let rows = [];
  const load = async () => {
    sessionStorage.setItem('catQ' + kind, q.value);
    const r = await API.get(`/api/catalog?kind=${kind}&q=${encodeURIComponent(q.value)}&category=${encodeURIComponent(cat.value)}`);
    rows = r.items;
    const cur = cat.value;
    cat.innerHTML = '<option value="">All categories</option>' + r.categories.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('');
    $('#cnt').textContent = `${rows.length} item${rows.length === 1 ? '' : 's'}`;
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    $('#list').innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Code</th><th>Item</th><th>Category</th><th>${isP ? 'UOM' : 'Unit'}</th><th class="num">${isP ? 'Unit price' : 'Rate'}</th>${isP ? '<th class="num">Last paid</th>' : ''}<th></th></tr></thead><tbody>
      ${rows.map((it, i) => `<tr><td class="faint mono">${esc(it.code)}</td><td><strong>${hl(it.name, words)}</strong>${it.description ? `<div class="sub">${hl(it.description, words)}</div>` : ''}</td><td>${esc(it.category) || '<span class="faint">—</span>'}</td><td>${esc(it.unit)}</td><td class="num gold">${money(it.rate)}</td>
        ${isP ? `<td class="num">${it.last_rate != null ? `${money(it.last_rate)}<div class="sub">${esc(it.last_vendor || '')} · ${fmtDate(it.last_date)}</div>` : '<span class="faint">—</span>'}</td>` : ''}
        <td class="acts"><button class="btn sm icon" data-edit="${i}" title="Edit">${icon('edit')}</button><button class="btn sm icon danger" data-del="${i}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>`
      : (q.value || cat.value) ? '<div class="empty"><div class="big">No matching items</div>Try a different search.</div>'
        : `<div class="empty"><div class="big">Your ${LIST_NAMES[kind]} is empty</div><p>Upload your price list from Excel, add items one by one, or load a sample list to try it out.</p><div class="row-gap" style="justify-content:center"><button class="btn gold" data-up>${icon('upload')}Upload Excel / CSV</button><button class="btn" data-sample>Load sample list</button></div></div>`;
  };
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 180); });
  cat.onchange = () => load().catch(fail);
  $('#add').onclick = () => catalogForm(kind).then((r) => r && load());
  $('#up').onclick = () => uploadDialog(kind).then((r) => r && load());
  $('#clr').onclick = async () => {
    if (!(await confirmBox(`Clear the whole ${LIST_NAMES[kind]}?`, `Every item in the ${LIST_NAMES[kind]} will be deleted. Existing BOQs, quotations and expenses are not changed. A backup is made first.`, 'Clear list'))) return;
    try { const r = await API.post(`/api/catalog-clear?kind=${kind}`); dropListCache(kind); toast(`${r.deleted} items deleted`); load(); } catch (e) { fail(e); }
  };
  $('#list').addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-up]')) { if (await uploadDialog(kind)) load(); return; }
      if (e.target.closest('[data-sample]')) { await API.post(`/api/lists-sample?kind=${kind}`); dropListCache(kind); toast('Sample list loaded'); load(); return; }
      const ed = e.target.closest('[data-edit]'); const dl = e.target.closest('[data-del]');
      if (ed && await catalogForm(kind, rows[ed.dataset.edit])) load();
      if (dl) {
        const it = rows[dl.dataset.del];
        if (await confirmBox('Delete item?', `Delete <strong>${esc(it.name)}</strong> from the ${LIST_NAMES[kind]}? Existing BOQs, quotations and expenses keep their copy.`)) {
          await API.del(`/api/catalog/${it.id}`); dropListCache(kind); toast('Item deleted'); load();
        }
      }
    } catch (err) { fail(err); }
  });
  await load();
}

// ---------------- Vendors page ----------------
async function viewVendors() {
  page({
    title: 'Vendors & Suppliers', crumb: 'Lists',
    actions: `<button class="btn" id="up">${icon('upload')}Upload Excel / CSV</button><a class="btn" href="/api/vendors-export">${icon('download')}Export</a><button class="btn gold" id="add">${icon('plus')}Add vendor</button>`,
    body: `<p class="help" style="margin-top:-6px">Suppliers, labour teams, contractors and transport. They appear in a dropdown when you add an expense, and you can filter expenses by vendor.</p>
      <div class="toolbar"><div class="search">${icon('search')}<input type="search" id="q" placeholder="Search name, contact, phone…"></div><select id="ty"><option value="">All types</option>${META.vendorTypes.map((t) => `<option>${t}</option>`).join('')}</select><div class="spacer"></div><span class="muted" id="cnt"></span></div>
      <div class="card"><div class="bd flush tablewrap" id="list"></div></div>`,
  });
  const q = $('#q'); const ty = $('#ty');
  let rows = [];
  const load = async () => {
    rows = await API.get(`/api/vendors?q=${encodeURIComponent(q.value)}&type=${encodeURIComponent(ty.value)}`);
    $('#cnt').textContent = `${rows.length} vendor${rows.length === 1 ? '' : 's'}`;
    $('#list').innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Vendor</th><th>Type</th><th>Phone</th><th>Address</th><th class="num">Total spent</th><th class="num">Entries</th><th>Last purchase</th><th></th></tr></thead><tbody>
      ${rows.map((v, i) => `<tr class="click" data-i="${i}"><td><strong>${esc(v.name)}</strong>${v.contact_person ? `<div class="sub">${esc(v.contact_person)}</div>` : ''}</td><td><span class="badge plain vt-${esc(v.type)}">${esc(v.type)}</span></td><td>${v.phone ? `<a href="tel:${esc(v.phone)}" data-stop>${esc(v.phone)}</a>` : '<span class="faint">—</span>'}</td><td>${esc(v.address) || '<span class="faint">—</span>'}</td>
        <td class="num">${money(v.spent)}</td><td class="num">${v.entries}</td><td>${v.last_date ? fmtDate(v.last_date) : '<span class="faint">—</span>'}</td>
        <td class="acts"><button class="btn sm icon" data-edit="${i}" title="Edit">${icon('edit')}</button><button class="btn sm icon danger" data-del="${i}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>`
      : (q.value || ty.value) ? '<div class="empty"><div class="big">No matching vendors</div></div>'
        : `<div class="empty"><div class="big">No vendors yet</div><p>Upload your vendor list from Excel, add vendors one by one, or load a sample list.</p><div class="row-gap" style="justify-content:center"><button class="btn gold" data-up>${icon('upload')}Upload Excel / CSV</button><button class="btn" data-sample>Load sample list</button></div></div>`;
  };
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 180); });
  ty.onchange = () => load().catch(fail);
  $('#add').onclick = () => vendorForm().then((r) => r && load());
  $('#up').onclick = () => uploadDialog('vendors').then((r) => r && load());
  $('#list').addEventListener('click', async (e) => {
    try {
      if (e.target.closest('[data-stop]')) return;
      if (e.target.closest('[data-up]')) { if (await uploadDialog('vendors')) load(); return; }
      if (e.target.closest('[data-sample]')) { await API.post('/api/lists-sample?kind=vendors'); dropListCache('vendors'); toast('Sample vendors loaded'); load(); return; }
      const ed = e.target.closest('[data-edit]'); const dl = e.target.closest('[data-del]'); const tr = e.target.closest('tr[data-i]');
      if (ed) { if (await vendorForm(rows[ed.dataset.edit])) load(); return; }
      if (dl) {
        const v = rows[dl.dataset.del];
        if (await confirmBox('Delete vendor?', `Delete <strong>${esc(v.name)}</strong>? Their ${v.entries} expense entries are kept and still show the name.`)) { await API.del(`/api/vendors/${v.id}`); dropListCache('vendors'); toast('Vendor deleted'); load(); }
        return;
      }
      if (tr) { sessionStorage.setItem('expVendor', rows[tr.dataset.i].id); go('#/expenses'); }
    } catch (err) { fail(err); }
  });
  await load();
}

// ---------------- Expenses (purchase bills) ----------------
const UNIT_OPTS = ['pcs', 'sheet', 'sft', 'rft', 'bag', 'box', 'roll', 'kg', 'ltr', 'bucket', 'tin', 'coil', 'cft', 'day', 'trip', 'lot', 'nos', 'set', 'month'];

// New expense: one bill from one vendor with one or more items. Editing: a single item.
async function expenseForm(ex = {}, projectId) {
  const editing = !!ex.id;
  const [projects] = await Promise.all([projectId ? null : API.get('/api/projects'), loadList('purchase', true), loadList('vendors', true)]);
  const blank = () => ({ item_id: null, description: '', unit: '', quantity: '', rate: '', amount: '', list_rate: null, update_price: false });
  let lines = editing
    ? [{ item_id: ex.item_id, description: ex.description, unit: ex.unit || '', quantity: ex.quantity ?? '', rate: ex.rate ?? '', amount: ex.quantity == null || ex.rate == null ? ex.amount : '', list_rate: ex.list_rate, update_price: false }]
    : [blank()];
  let vendorId = ex.vendor_id || null;
  const lineAmount = (l) => (l.quantity !== '' && l.rate !== '' && num(l.quantity) > 0 ? num(l.quantity) * num(l.rate) : num(l.amount));
  return modal({
    title: editing ? 'Edit expense' : 'Add expense', wide: true, okText: editing ? 'Save' : 'Save expense',
    body: `<div class="grid3" style="grid-template-columns:${projects ? '2fr 1fr 1fr 1fr' : '1fr 1fr 1fr'}">
        ${projects ? fSelect('project_id', 'Project', [['', 'Choose a project…'], ...projects.map((x) => [x.id, `${x.name} — ${x.client_name || ''}`])], ex.project_id || '', { req: true }) : `<input type="hidden" name="project_id" value="${projectId}">`}
        ${fInput('date', 'Date paid', ex.date || today(), { type: 'date', req: true })}
        ${fInput('reference', 'Bill / memo no.', ex.reference)}
        ${fSelect('pay_method', 'Paid by', [['', '—'], ...PAY_METHODS], editing ? ex.pay_method || '' : (localStorage.getItem('void_expMethod') || 'Cash'))}
      </div>
      <div class="grid2" style="margin-top:14px;grid-template-columns:2fr 1fr">
        <div class="field"><label>Vendor / supplier / labour</label><input type="text" id="vin" value="${esc(ex.paid_to || '')}" placeholder="Click to choose — or type a name, or a type such as labour"><div class="hint" id="vhint"></div></div>
        <div class="field" id="vtWrap" hidden><label>New vendor type</label><select id="vt">${META.vendorTypes.map((t) => `<option>${t}</option>`).join('')}</select></div>
      </div>
      <div class="tablewrap" style="margin-top:16px"><table class="sheet lines" style="min-width:760px"><thead><tr><th>Item <span class="faint" style="text-transform:none;letter-spacing:0">— type to search Purchase List</span></th><th style="width:86px">UOM</th><th class="num" style="width:90px">Qty</th><th class="num" style="width:150px">Unit price ৳</th><th class="num" style="width:130px">Amount ৳</th><th style="width:34px"></th></tr></thead><tbody id="lb"></tbody></table></div>
      ${editing ? '' : `<div class="row-gap" style="margin-top:10px"><button type="button" class="btn sm" id="addL">${icon('plus')}Add another item</button><button type="button" class="btn sm" id="pickL">${icon('list')}Pick several from Purchase List</button></div>`}
      <div class="row-gap" style="margin-top:16px;justify-content:space-between;align-items:flex-end">
        <div style="display:flex;flex-direction:column;gap:8px">
          <label class="chk"><input type="checkbox" id="saveNew" checked> Add new items and vendors to my lists</label>
          <label class="chk"><input type="checkbox" id="printPV" ${pref('printVoucher', false) ? 'checked' : ''}> Open the paid copy (payment voucher) after saving</label>
        </div>
        <div class="totals" style="width:300px"><div class="r grand" style="margin-top:0;border-top:0;padding-top:0"><span>Total</span><span id="tot">৳ 0</span></div></div>
      </div>
      <datalist id="uomOpts">${UNIT_OPTS.map((u) => `<option value="${u}">`).join('')}</datalist>`,
    onOpen: (form) => {
      const vin = $('#vin', form);
      const vendorKnown = () => { const v = LISTS.vendors.find((x) => x.name.toLowerCase() === vin.value.trim().toLowerCase()); return v || null; };
      const updVendor = () => {
        const v = vendorKnown();
        vendorId = v ? v.id : null;
        const typed = vin.value.trim();
        $('#vtWrap', form).hidden = !typed || !!v;
        $('#vhint', form).innerHTML = v ? `<span class="badge plain vt-${esc(v.type)}">${esc(v.type)}</span> ${esc(v.phone || '')}` : typed ? '<span class="gold">New vendor</span> — will be added to your vendor list' : '';
      };
      autocomplete(vin, { kind: 'vendors', showAll: true, onPick: (v) => { vin.value = v.name; updVendor(); const first = $('#lb input[data-k=description]', form); if (first && !first.value) first.focus(); } });
      vin.addEventListener('input', updVendor);
      updVendor();

      const total = () => { $('#tot', form).textContent = money(Math.round(lines.reduce((s, l) => s + lineAmount(l), 0) * 100) / 100); };
      const priceNote = (l) => {
        if (l.list_rate == null || !l.item_id) return '';
        const changed = l.rate !== '' && Math.abs(num(l.rate) - num(l.list_rate)) > 0.001;
        return `<div class="pnote">List ${money(l.list_rate)}${changed ? ` · <label class="chk sm"><input type="checkbox" data-up ${l.update_price ? 'checked' : ''}> update list price</label>` : ''}</div>`;
      };
      const refreshLine = (tr, i) => {
        const l = lines[i];
        const auto = l.quantity !== '' && l.rate !== '' && num(l.quantity) > 0;
        const amt = $('input[data-k=amount]', tr);
        amt.readOnly = auto;
        amt.classList.toggle('auto', auto);
        if (auto) amt.value = fmtNum(Math.round(num(l.quantity) * num(l.rate) * 100) / 100);
        $('.pn', tr).innerHTML = priceNote(l);
        total();
      };
      const render = (focusIdx, focusKey = 'description') => {
        $('#lb', form).innerHTML = lines.map((l, i) => `<tr data-i="${i}">
          <td><input type="text" data-k="description" value="${esc(l.description)}" placeholder="e.g. gypsum, mdf, carpenter…"></td>
          <td><input type="text" data-k="unit" value="${esc(l.unit)}" list="uomOpts"></td>
          <td><input type="text" class="n" data-k="quantity" value="${esc(l.quantity)}" inputmode="decimal" placeholder="0"></td>
          <td><input type="text" class="n" data-k="rate" value="${esc(l.rate)}" inputmode="decimal" placeholder="0"><div class="pn"></div></td>
          <td><input type="text" class="n" data-k="amount" value="${l.amount === '' ? '' : esc(fmtNum(l.amount))}" inputmode="decimal" placeholder="or amount"></td>
          <td class="rowacts">${editing ? '' : `<button type="button" class="x" data-rm title="Remove">${icon('x').replace('<svg', '<svg width="14" height="14" stroke="currentColor" fill="none" stroke-width="2"')}</button>`}</td></tr>`).join('');
        $$('#lb tr', form).forEach((tr) => {
          const i = +tr.dataset.i;
          refreshLine(tr, i);
          autocomplete($('input[data-k=description]', tr), {
            kind: 'purchase',
            onPick: (it) => {
              const l = lines[i];
              Object.assign(l, { item_id: it.id, description: it.name, unit: it.unit || l.unit, rate: it.rate, list_rate: it.rate, update_price: false });
              $('input[data-k=description]', tr).value = l.description;
              $('input[data-k=unit]', tr).value = l.unit;
              $('input[data-k=rate]', tr).value = l.rate;
              refreshLine(tr, i);
              const qn = $('input[data-k=quantity]', tr); qn.focus(); qn.select();
            },
          });
        });
        if (focusIdx !== undefined) { const f = $(`#lb tr[data-i="${focusIdx}"] input[data-k=${focusKey}]`, form); if (f) f.focus(); }
        total();
      };
      const lb = $('#lb', form);
      lb.addEventListener('input', (e) => {
        const inp = e.target.closest('input'); if (!inp) return;
        const tr = inp.closest('tr'); const i = +tr.dataset.i; const l = lines[i];
        if (inp.matches('[data-up]')) { l.update_price = inp.checked; return; }
        const k = inp.dataset.k;
        l[k] = inp.value;
        if (k === 'description') {
          // typed text no longer matches the picked item → treat as a new / free-text item
          const it = l.item_id && LISTS.purchase.find((x) => x.id === l.item_id);
          if (!it || it.name.toLowerCase() !== inp.value.trim().toLowerCase()) { l.item_id = null; l.list_rate = null; }
        }
        if (k === 'amount') l.amount = inp.value;
        refreshLine(tr, i);
      });
      lb.addEventListener('change', (e) => { if (e.target.matches('[data-up]')) lines[+e.target.closest('tr').dataset.i].update_price = e.target.checked; });
      lb.addEventListener('keydown', (e) => {
        // Enter on the last line's amount/price adds a new line
        if (e.key === 'Enter' && e.target.matches('input[data-k]')) {
          e.preventDefault();
          const i = +e.target.closest('tr').dataset.i;
          if (!editing && i === lines.length - 1 && ['rate', 'amount', 'quantity'].includes(e.target.dataset.k)) { lines.push(blank()); render(lines.length - 1); }
        }
      });
      lb.addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) { lines.splice(+e.target.closest('tr').dataset.i, 1); if (!lines.length) lines.push(blank()); render(); } });
      if (!editing) {
        $('#addL', form).onclick = () => { lines.push(blank()); render(lines.length - 1); };
        $('#pickL', form).onclick = async () => {
          const picked = await pickFromList('purchase');
          if (!picked) return;
          lines = lines.filter((l) => l.description.trim() || num(l.amount));
          for (const it of picked) lines.push({ item_id: it.id, description: it.name, unit: it.unit || '', quantity: '', rate: it.rate, amount: '', list_rate: it.rate, update_price: false });
          render(lines.length - picked.length, 'quantity');
        };
      }
      render();
    },
    onOk: async (data) => {
      const vendorName = $('#vin').value.trim();
      const print = $('#printPV').checked;
      setPref('printVoucher', print);
      try { localStorage.setItem('void_expMethod', data.pay_method || ''); } catch (_) { /* ignore */ }
      const header = {
        project_id: data.project_id, date: data.date, reference: data.reference, pay_method: data.pay_method,
        vendor_id: vendorId, vendor_name: vendorName, vendor_type: $('#vt').value, save_new: $('#saveNew').checked,
      };
      if (!header.project_id) throw new Error('Please choose a project');
      const clean = lines.filter((l) => l.description.trim() || num(l.amount) || num(l.rate))
        .map((l) => ({ item_id: l.item_id, description: l.description.trim(), unit: l.unit, quantity: l.quantity, rate: l.rate, amount: l.quantity !== '' && l.rate !== '' ? '' : l.amount, update_price: l.update_price }));
      if (!clean.length) throw new Error('Add at least one item');
      let r;
      const tab = print ? pendingTab() : null;
      try {
        if (editing) {
          r = await API.put(`/api/expenses/${ex.id}`, { ...header, ...clean[0], paid_to: vendorName });
          toast('Expense updated');
          if (tab) tab.go(voucherUrl(r.id));
        } else {
          r = await API.post('/api/expenses-batch', { ...header, lines: clean });
          toast(`${r.created} item${r.created === 1 ? '' : 's'} saved — ${money(r.total)}`);
          if (tab) tab.go(voucherUrl(r.items[0].id));
        }
      } catch (e) { if (tab) tab.cancel(); throw e; }
      dropListCache('purchase', 'vendors');
      return r;
    },
  });
}

function expensesTable(rows, showProject) {
  if (!rows.length) return '<div class="empty"><div class="big">No expenses found</div>Add material purchases, labour and other project costs.</div>';
  return `<table class="tbl"><thead><tr><th>Date</th>${showProject ? '<th>Project</th>' : ''}<th>Item</th><th>Vendor</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th><th></th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr><td style="white-space:nowrap">${fmtDate(r.date)}</td>${showProject ? `<td><a href="#/projects/${r.project_id}/expenses">${esc(r.project_name)}</a></td>` : ''}
      <td>${esc(r.description)}${r.reference ? `<div class="sub">Bill ${esc(r.reference)}</div>` : ''}</td>
      <td>${esc(r.paid_to) || '<span class="faint">—</span>'}${r.vendor_type || r.pay_method ? `<div class="sub">${[r.vendor_type, r.pay_method && 'paid by ' + r.pay_method].filter(Boolean).map(esc).join(' · ')}</div>` : ''}</td>
      <td class="num">${r.quantity != null ? `${fmtNum(r.quantity)} <span class="faint">${esc(r.unit || '')}</span>` : '<span class="faint">—</span>'}</td>
      <td class="num">${r.rate != null ? money(r.rate) : '<span class="faint">—</span>'}${r.rate != null && r.list_rate != null && Math.abs(r.rate - r.list_rate) > 0.001 ? `<div class="sub" title="Purchase List price">list ${money(r.list_rate)}</div>` : ''}</td>
      <td class="num">${money(r.amount)}</td>
      <td class="acts"><a class="btn sm" href="${voucherUrl(r.id)}" target="_blank" title="Paid copy (payment voucher) for the vendor">${icon('print')}Paid copy</a><button class="btn sm icon" data-edit="${i}" title="Edit">${icon('edit')}</button><button class="btn sm icon danger" data-del="${i}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}
  </tbody><tfoot><tr><td colspan="${showProject ? 6 : 5}">Total (${rows.length} entr${rows.length === 1 ? 'y' : 'ies'})</td><td class="num">${money(rows.reduce((s, r) => s + r.amount, 0))}</td><td></td></tr></tfoot></table>`;
}

function tabExpenses(p, box) {
  box.innerHTML = `<div class="card"><div class="hd"><h3>Project expenses</h3><button class="btn gold sm" id="addExp">${icon('plus')}Add expense</button></div><div class="bd flush tablewrap" id="expList">${expensesTable(p.expense_list)}</div></div>`;
  $('#addExp').onclick = () => expenseForm({}, p.id).then((r) => r && route());
  bindRowActions($('#expList'), () => p.expense_list, { edit: (r) => expenseForm(r, p.id), del: delExpense, reload: route });
}

async function viewExpenses() {
  const [projects, vendors] = await Promise.all([API.get('/api/projects'), API.get('/api/vendors')]);
  const byType = META.vendorTypes.map((t) => [t, vendors.filter((v) => v.type === t)]).filter(([, l]) => l.length);
  page({
    title: 'Expenses', crumb: 'Finance',
    actions: `<a class="btn" href="/api/export/csv/expenses">${icon('download')}Export CSV</a><button class="btn gold" id="add">${icon('plus')}Add expense</button>`,
    body: `<div class="toolbar">
        <div class="search" style="min-width:220px">${icon('search')}<input type="search" id="q" placeholder="Item, vendor, bill no…"></div>
        <select id="fp"><option value="">All projects</option>${projects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select>
        <select id="fv"><option value="">All vendors</option>${byType.map(([t, l]) => `<optgroup label="${esc(t)}">${l.map((v) => `<option value="${v.id}">${esc(v.name)}</option>`).join('')}</optgroup>`).join('')}</select>
        <select id="ft"><option value="">All vendor types</option>${META.vendorTypes.map((t) => `<option>${t}</option>`).join('')}</select>
        <input type="date" id="from" style="width:auto" title="From"><input type="date" id="to" style="width:auto" title="To">
        <button class="btn sm ghost" id="clr">Clear filters</button>
      </div>
      <div class="card"><div class="bd flush tablewrap" id="list"></div></div>`,
  });
  const f = { q: $('#q'), project_id: $('#fp'), vendor_id: $('#fv'), vendor_type: $('#ft'), from: $('#from'), to: $('#to') };
  const saved = JSON.parse(sessionStorage.getItem('expFilters') || '{}');
  for (const [k, el] of Object.entries(f)) el.value = saved[k] || '';
  const v = sessionStorage.getItem('expVendor');
  if (v) { f.vendor_id.value = v; sessionStorage.removeItem('expVendor'); }
  let rows = [];
  const load = async () => {
    const qs = Object.entries(f).map(([k, el]) => `${k}=${encodeURIComponent(el.value)}`).join('&');
    sessionStorage.setItem('expFilters', JSON.stringify(Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))));
    rows = await API.get('/api/expenses?' + qs);
    $('#list').innerHTML = expensesTable(rows, true);
  };
  let timer;
  f.q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load().catch(fail), 200); });
  for (const k of ['project_id', 'vendor_id', 'vendor_type', 'from', 'to']) f[k].onchange = () => load().catch(fail);
  $('#clr').onclick = () => { for (const el of Object.values(f)) el.value = ''; load().catch(fail); };
  $('#add').onclick = () => expenseForm({ project_id: f.project_id.value }).then((r) => r && load());
  bindRowActions($('#list'), () => rows, { edit: (r) => expenseForm(r), del: delExpense, reload: load });
  await load();
}
