'use strict';
// Product List (for BOQ / quotations), Purchase List (for expenses) and Vendors,
// including bulk upload from Excel (.xlsx) or CSV.
const db = require('./db');
const { xlsx, readTable } = require('./files');
const { HttpError, bad, notFound, num, str, round2 } = require('./util');

const KINDS = {
  product: { label: 'Product List', codePrefix: 'PRD', sheet: 'Product List', unitHead: 'Unit', rateHead: 'Rate' },
  purchase: { label: 'Purchase List', codePrefix: 'PUR', sheet: 'Purchase List', unitHead: 'UOM', rateHead: 'Unit Price' },
};
const kindOf = (k) => (KINDS[k] ? k : bad('Unknown list'));

// ---------------- catalog (product + purchase items) ----------------
const codeNum = (code, pre) => { const m = code && code.startsWith(pre) ? /(\d+)$/.exec(code) : null; return m ? parseInt(m[1], 10) : 0; };
async function nextCode(kind) {
  const pre = KINDS[kind].codePrefix + '-';
  let max = 0;
  for (const r of await db.all('SELECT code FROM catalog_items WHERE kind = ? AND code LIKE ?', kind, pre + '%')) max = Math.max(max, codeNum(r.code, pre));
  return pre + String(max + 1).padStart(3, '0');
}

function itemFields(b) {
  const name = str(b.name, 300);
  if (!name) bad('Item name is required');
  const rate = num(b.rate, NaN);
  if (b.rate !== undefined && b.rate !== '' && b.rate !== null && !Number.isFinite(rate)) bad(`Price "${b.rate}" is not a number`);
  if (Number.isFinite(rate) && rate < 0) bad('Price cannot be negative');
  return {
    code: str(b.code, 50), name, description: str(b.description, 2000), category: str(b.category, 120),
    unit: str(b.unit, 30), rate: Number.isFinite(rate) ? round2(rate) : 0, notes: str(b.notes, 1000),
  };
}

const catalog = {
  async list(q) {
    const kind = kindOf(q.kind);
    const where = ['ci.kind = ?']; const p = [kind];
    if (q.category) { where.push('ci.category = ?'); p.push(q.category); }
    if (q.q) {
      for (const w of str(q.q, 100).split(/\s+/).filter(Boolean)) {
        where.push("(ci.name || ' ' || ci.code || ' ' || ci.description || ' ' || ci.category) LIKE ?");
        p.push(`%${w}%`);
      }
    }
    const extra = kind === 'purchase'
      ? `, (SELECT e.rate FROM expenses e WHERE e.item_id = ci.id AND e.rate IS NOT NULL ORDER BY e.date DESC, e.id DESC LIMIT 1) AS last_rate,
         (SELECT e.paid_to FROM expenses e WHERE e.item_id = ci.id ORDER BY e.date DESC, e.id DESC LIMIT 1) AS last_vendor,
         (SELECT e.date FROM expenses e WHERE e.item_id = ci.id ORDER BY e.date DESC, e.id DESC LIMIT 1) AS last_date`
      : '';
    return db.all(`SELECT ci.* ${extra} FROM catalog_items ci WHERE ${where.join(' AND ')} ORDER BY ci.category COLLATE NOCASE, ci.name COLLATE NOCASE`, ...p);
  },
  async categories(kind) {
    return (await db.all("SELECT DISTINCT category FROM catalog_items WHERE kind = ? AND category <> '' ORDER BY category COLLATE NOCASE", kindOf(kind))).map((r) => r.category);
  },
  async get(id) { return (await db.one('SELECT * FROM catalog_items WHERE id = ?', id)) || notFound('Item not found'); },
  async create(b) {
    const kind = kindOf(b.kind);
    const f = itemFields(b);
    if (f.code && await db.one('SELECT id FROM catalog_items WHERE kind = ? AND code = ? COLLATE NOCASE', kind, f.code)) bad(`Code ${f.code} is already used`);
    const r = await db.tx(async () => db.run(`INSERT INTO catalog_items (kind, code, name, description, category, unit, rate, notes) VALUES (?,?,?,?,?,?,?,?)`,
      kind, f.code || await nextCode(kind), f.name, f.description, f.category, f.unit, f.rate, f.notes));
    return catalog.get(r.lastInsertRowid);
  },
  async update(id, b) {
    const cur = await catalog.get(id);
    const f = itemFields({ ...cur, ...b });
    if (f.code && await db.one('SELECT id FROM catalog_items WHERE kind = ? AND code = ? COLLATE NOCASE AND id <> ?', cur.kind, f.code, id)) bad(`Code ${f.code} is already used`);
    await db.run(`UPDATE catalog_items SET code=?, name=?, description=?, category=?, unit=?, rate=?, notes=?, updated_at=datetime('now','localtime') WHERE id=?`,
      f.code || cur.code || await nextCode(cur.kind), f.name, f.description, f.category, f.unit, f.rate, f.notes, id);
    return catalog.get(id);
  },
  async setRate(id, rate, unit) {
    await db.run(`UPDATE catalog_items SET rate = ?, unit = CASE WHEN ? <> '' THEN ? ELSE unit END, updated_at=datetime('now','localtime') WHERE id = ?`, round2(rate), unit || '', unit || '', id);
  },
  async remove(id) {
    if (!await db.one('SELECT id FROM catalog_items WHERE id = ?', id)) notFound();
    await db.batch([{ sql: 'UPDATE expenses SET item_id = NULL WHERE item_id = ?', args: [id] }, { sql: 'DELETE FROM catalog_items WHERE id = ?', args: [id] }]);
    return { ok: true };
  },
  async clear(kind) {
    kindOf(kind);
    const n = (await db.one('SELECT COUNT(*) AS n FROM catalog_items WHERE kind = ?', kind)).n;
    await db.batch([{ sql: 'UPDATE expenses SET item_id = NULL WHERE item_id IN (SELECT id FROM catalog_items WHERE kind = ?)', args: [kind] }, { sql: 'DELETE FROM catalog_items WHERE kind = ?', args: [kind] }]);
    return { deleted: n };
  },
  async findByName(kind, name) { return db.one('SELECT * FROM catalog_items WHERE kind = ? AND name = ? COLLATE NOCASE', kind, name); },
};

// ---------------- vendors ----------------
function normType(t) {
  const s = str(t, 50).toLowerCase();
  if (!s) return 'Supplier';
  const exact = db.VENDOR_TYPES.find((x) => x.toLowerCase() === s);
  if (exact) return exact;
  if (/labou?r|worker|mistri|carpenter|painter|mason|helper/.test(s)) return 'Labour';
  if (/contract/.test(s)) return 'Contractor';
  if (/transport|truck|van|pickup|delivery/.test(s)) return 'Transport';
  if (/service|consult|render|design/.test(s)) return 'Service';
  if (/suppl|shop|store|dealer|material/.test(s)) return 'Supplier';
  return 'Other';
}
function vendorFields(b) {
  const name = str(b.name, 200);
  if (!name) bad('Vendor name is required');
  return { name, type: normType(b.type), contact_person: str(b.contact_person, 200), phone: str(b.phone, 100), address: str(b.address, 500), notes: str(b.notes, 1000) };
}
const VENDOR_SQL = `SELECT v.*,
    COALESCE((SELECT SUM(amount) FROM expenses WHERE vendor_id = v.id), 0) AS spent,
    (SELECT COUNT(*) FROM expenses WHERE vendor_id = v.id) AS entries,
    (SELECT MAX(date) FROM expenses WHERE vendor_id = v.id) AS last_date
  FROM vendors v`;
const vendors = {
  async list(q = {}) {
    const where = []; const p = [];
    if (q.type) { where.push('v.type = ?'); p.push(q.type); }
    if (q.q) { const s = `%${str(q.q, 100)}%`; where.push('(v.name LIKE ? OR v.contact_person LIKE ? OR v.phone LIKE ? OR v.address LIKE ?)'); p.push(s, s, s, s); }
    return db.all(`${VENDOR_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY v.name COLLATE NOCASE`, ...p);
  },
  async get(id) { return (await db.one(VENDOR_SQL + ' WHERE v.id = ?', id)) || notFound('Vendor not found'); },
  async create(b) {
    const f = vendorFields(b);
    if (await db.one('SELECT id FROM vendors WHERE name = ? COLLATE NOCASE', f.name)) bad(`A vendor called "${f.name}" already exists`);
    const r = await db.run('INSERT INTO vendors (name, type, contact_person, phone, address, notes) VALUES (?,?,?,?,?,?)', f.name, f.type, f.contact_person, f.phone, f.address, f.notes);
    return vendors.get(r.lastInsertRowid);
  },
  async update(id, b) {
    const cur = await vendors.get(id);
    const f = vendorFields({ ...cur, ...b });
    if (await db.one('SELECT id FROM vendors WHERE name = ? COLLATE NOCASE AND id <> ?', f.name, id)) bad(`A vendor called "${f.name}" already exists`);
    await db.batch([
      { sql: 'UPDATE vendors SET name=?, type=?, contact_person=?, phone=?, address=?, notes=? WHERE id=?', args: [f.name, f.type, f.contact_person, f.phone, f.address, f.notes, id] },
      // keep the name shown on this vendor's expenses in step
      { sql: 'UPDATE expenses SET paid_to = ? WHERE vendor_id = ?', args: [f.name, id] },
    ]);
    return vendors.get(id);
  },
  async remove(id) {
    if (!await db.one('SELECT id FROM vendors WHERE id = ?', id)) notFound();
    await db.batch([{ sql: 'UPDATE expenses SET vendor_id = NULL WHERE vendor_id = ?', args: [id] }, { sql: 'DELETE FROM vendors WHERE id = ?', args: [id] }]);
    return { ok: true };
  },
  async findByName(name) { return db.one('SELECT * FROM vendors WHERE name = ? COLLATE NOCASE', str(name, 200)); },
};

// ---------------- bulk upload ----------------
const ALIASES = {
  catalog: {
    code: ['code', 'item_code', 'sku', 'ref', 'ref_no', 'item_no'],
    name: ['item_name', 'name', 'item', 'product', 'product_name', 'material', 'material_name', 'title', 'particulars'],
    description: ['description', 'details', 'specification', 'specifications', 'spec', 'desc', 'remarks'],
    category: ['category', 'section', 'group', 'type', 'head', 'item_category'],
    unit: ['unit', 'uom', 'units', 'unit_of_measure', 'unit_of_measurement'],
    rate: ['rate', 'unit_price', 'price', 'unit_rate', 'cost', 'unit_cost', 'rate_bdt', 'price_bdt', 'amount'],
  },
  vendors: {
    name: ['name', 'vendor', 'vendor_name', 'supplier', 'supplier_name', 'company', 'company_name'],
    type: ['type', 'vendor_type', 'category', 'group'],
    contact_person: ['contact_person', 'contact', 'contact_name', 'person'],
    phone: ['phone', 'mobile', 'phone_no', 'phone_number', 'mobile_no', 'mobile_number', 'cell', 'contact_no'],
    address: ['address', 'location'],
    notes: ['notes', 'remarks', 'note', 'comments'],
  },
};
const normHead = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function mapHeaders(row, aliases) {
  const heads = row.map(normHead);
  const map = {};
  const used = new Set();
  // 1) exact matches, in alias priority order
  for (const [field, list] of Object.entries(aliases)) {
    for (const a of list) {
      const i = heads.findIndex((h, j) => h === a && !used.has(j));
      if (i >= 0) { map[field] = i; used.add(i); break; }
    }
  }
  // 2) headings that start with an alias, e.g. "Unit Price (BDT)" → unit_price_bdt
  const pairs = [];
  for (const [field, list] of Object.entries(aliases)) for (const a of list) pairs.push([field, a]);
  pairs.sort((x, y) => y[1].length - x[1].length);
  for (const [field, a] of pairs) {
    if (map[field] !== undefined) continue;
    const i = heads.findIndex((h, j) => !used.has(j) && h.startsWith(a + '_'));
    if (i >= 0) { map[field] = i; used.add(i); }
  }
  return map;
}

function parseUpload(buf, aliases) {
  let rows;
  try { rows = readTable(buf); } catch (e) { bad(e.message); }
  // The heading row may not be the first one (some sheets have a title above it).
  for (let h = 0; h < Math.min(rows.length, 10); h++) {
    const map = mapHeaders(rows[h] || [], aliases);
    if (map.name !== undefined) {
      const data = [];
      for (let i = h + 1; i < rows.length; i++) {
        const r = rows[i] || [];
        if (!r.some((c) => String(c || '').trim() !== '')) continue;
        const o = { _line: i + 1 };
        for (const [f, idx] of Object.entries(map)) o[f] = String(r[idx] == null ? '' : r[idx]).trim();
        data.push(o);
      }
      return { map, data };
    }
  }
  bad('Could not find the heading row. The first row must contain column names such as "Item Name", "Unit" and "Rate" — download the template to see the layout.');
}

function failIf(errors) {
  if (errors.length) throw new HttpError(400, 'Nothing was uploaded because some rows have problems:\n' + errors.slice(0, 15).join('\n') + (errors.length > 15 ? `\n…and ${errors.length - 15} more` : ''));
}

// Bulk upload is done in memory and written in one batch, so large price lists are quick in the cloud too.
async function importCatalog(kind, buf) {
  kindOf(kind);
  const { data } = parseUpload(buf, ALIASES.catalog);
  if (!data.length) bad('The file has headings but no item rows');
  const existing = await db.all('SELECT * FROM catalog_items WHERE kind = ?', kind);
  const byCode = new Map(existing.filter((x) => x.code).map((x) => [x.code.toLowerCase(), x]));
  const byName = new Map(existing.map((x) => [x.name.toLowerCase(), x]));
  const pre = KINDS[kind].codePrefix + '-';
  let maxCode = existing.reduce((m, x) => Math.max(m, codeNum(x.code, pre)), 0);
  const stmts = []; const errors = []; let added = 0; let updated = 0;
  for (const r of data) {
    try {
      if (!r.name) { if (r.code || r.rate) bad('Item name is empty'); continue; }
      const body = Object.fromEntries(Object.entries(r).filter(([k, v]) => k !== '_line' && !(k === 'rate' && v === '')));
      const ex = (r.code && byCode.get(r.code.toLowerCase())) || byName.get(r.name.toLowerCase());
      if (ex) {
        const f = itemFields({ ...ex, ...body });
        const code = f.code || ex.code;
        if (code && code.toLowerCase() !== (ex.code || '').toLowerCase() && byCode.has(code.toLowerCase())) bad(`Code ${code} is already used`);
        stmts.push({ sql: `UPDATE catalog_items SET code=?, name=?, description=?, category=?, unit=?, rate=?, updated_at=datetime('now','localtime') WHERE id=?`, args: [code, f.name, f.description, f.category, f.unit, f.rate, ex.id] });
        Object.assign(ex, f, { code });
        byName.set(f.name.toLowerCase(), ex); if (code) byCode.set(code.toLowerCase(), ex);
        updated++;
      } else {
        const f = itemFields(body);
        if (f.code && byCode.has(f.code.toLowerCase())) bad(`Code ${f.code} is already used`);
        const code = f.code || pre + String(++maxCode).padStart(3, '0');
        stmts.push({ sql: 'INSERT INTO catalog_items (kind, code, name, description, category, unit, rate, notes) VALUES (?,?,?,?,?,?,?,?)', args: [kind, code, f.name, f.description, f.category, f.unit, f.rate, f.notes] });
        const rec = { ...f, code };
        byName.set(f.name.toLowerCase(), rec); byCode.set(code.toLowerCase(), rec);
        added++;
      }
    } catch (e) { errors.push(`Row ${r._line}: ${e.message}`); }
  }
  failIf(errors);
  await db.tx(() => db.batch(stmts));
  return { added, updated };
}

async function importVendors(buf) {
  const { data } = parseUpload(buf, ALIASES.vendors);
  if (!data.length) bad('The file has headings but no vendor rows');
  const byName = new Map((await db.all('SELECT * FROM vendors')).map((v) => [v.name.toLowerCase(), v]));
  const stmts = []; const errors = []; let added = 0; let updated = 0;
  for (const r of data) {
    try {
      if (!r.name) continue;
      const body = Object.fromEntries(Object.entries(r).filter(([k]) => k !== '_line'));
      const ex = byName.get(r.name.toLowerCase());
      if (ex) {
        const f = vendorFields({ ...ex, ...body });
        stmts.push({ sql: 'UPDATE vendors SET name=?, type=?, contact_person=?, phone=?, address=?, notes=? WHERE id=?', args: [f.name, f.type, f.contact_person, f.phone, f.address, f.notes, ex.id] });
        Object.assign(ex, f); updated++;
      } else {
        const f = vendorFields(body);
        stmts.push({ sql: 'INSERT INTO vendors (name, type, contact_person, phone, address, notes) VALUES (?,?,?,?,?,?)', args: [f.name, f.type, f.contact_person, f.phone, f.address, f.notes] });
        byName.set(f.name.toLowerCase(), f); added++;
      }
    } catch (e) { errors.push(`Row ${r._line}: ${e.message}`); }
  }
  failIf(errors);
  await db.tx(() => db.batch(stmts));
  return { added, updated };
}

// Excel templates / exports (same columns, so an export can be edited and uploaded again)
function catalogSheet(kind, rows) {
  const k = KINDS[kindOf(kind)];
  return { name: k.sheet, columns: ['Code', 'Item Name', 'Description', 'Category', k.unitHead, k.rateHead], rows };
}
function catalogTemplate(kind) {
  const ex = kind === 'product'
    ? [['', 'Gypsum false ceiling', '12mm gypsum board on GI frame, joint taping, putty and 2 coats paint', 'Ceiling', 'sft', 160],
      ['', 'Wardrobe — laminate finish', '18mm board carcass, 1mm laminate, soft-close hinges', 'Furniture', 'rft', 9800],
      ['', 'LED downlight 9W', 'Supply and fixing, warm white', 'Electrical', 'nos', 1200]]
    : [['', 'Gypsum board 12mm', '4 ft × 8 ft sheet', 'Boards', 'pcs', 650],
      ['', 'Plastic emulsion paint 18L', 'Premium interior', 'Paint', 'bucket', 8200],
      ['', 'Carpenter (daily)', 'Per person per day', 'Labour', 'day', 1200]];
  return xlsx([catalogSheet(kind, ex)]);
}
async function catalogExport(kind) {
  return xlsx([catalogSheet(kind, (await catalog.list({ kind })).map((r) => [r.code, r.name, r.description, r.category, r.unit, r.rate]))]);
}
const VENDOR_COLS = ['Name', 'Type', 'Contact Person', 'Phone', 'Address', 'Notes'];
function vendorTemplate() {
  return xlsx([{ name: 'Vendors', columns: VENDOR_COLS, rows: [
    ['Hatirpool Timber', 'Supplier', 'Mr. Salam', '+880 1711-000000', 'Hatirpool, Dhaka', 'Boards and veneer'],
    ['Kader Woodworks', 'Labour', 'Kader', '+880 1811-000000', 'Mirpur 10', 'Carpentry team'],
    ['City Pickup Service', 'Transport', '', '+880 1911-000000', '', ''],
  ] }]);
}
async function vendorExport() {
  return xlsx([{ name: 'Vendors', columns: VENDOR_COLS, rows: (await vendors.list()).map((v) => [v.name, v.type, v.contact_person, v.phone, v.address, v.notes]) }]);
}

// ---------------- sample lists ----------------
const SAMPLE_PRODUCTS = [
  ['Ceiling', 'Gypsum false ceiling (plain)', '12mm gypsum board on GI frame, joint taping, putty and 2 coats paint', 'sft', 160],
  ['Ceiling', 'Gypsum false ceiling with cove light', 'Gypsum ceiling with cove profile for LED strip (light fittings separate)', 'sft', 190],
  ['Ceiling', 'Acoustic tile ceiling 2\'×2\'', 'Mineral fibre tiles on exposed T-grid', 'sft', 210],
  ['Ceiling', 'Wooden ceiling batten', 'Teak-finish battens on MDF backing, PU lacquer', 'sft', 520],
  ['Walls', 'Wall paneling — veneer', 'Natural veneer on 18mm MDF with PU lacquer finish', 'sft', 950],
  ['Walls', 'Fluted MDF wall panel', 'Fluted MDF panel with PU paint finish', 'sft', 780],
  ['Walls', 'Wallpaper', 'Imported wallpaper including surface preparation and fixing', 'sft', 120],
  ['Walls', 'Plastic emulsion paint', 'Putty, primer and 2 coats premium plastic emulsion', 'sft', 38],
  ['Walls', 'Weather coat exterior paint', 'Primer and 2 coats weather-proof paint', 'sft', 45],
  ['Flooring', 'Homogeneous tiles 24"×24"', 'Supply and laying with tile adhesive and grout', 'sft', 220],
  ['Flooring', 'Italian marble flooring', 'Supply, laying, grinding and polishing', 'sft', 680],
  ['Flooring', 'Engineered wooden flooring', '14mm engineered wood with underlay', 'sft', 450],
  ['Flooring', 'Carpet tiles (commercial)', 'Nylon carpet tiles 50×50 cm', 'sft', 260],
  ['Flooring', 'Wooden skirting 4"', 'Solid wood skirting with lacquer', 'rft', 180],
  ['Furniture', 'Wardrobe — laminate finish', '18mm board carcass, 1mm laminate, soft-close hinges', 'rft', 9800],
  ['Furniture', 'Wardrobe — lacquer finish', 'MDF shutters with PU lacquer, soft-close hardware', 'rft', 14500],
  ['Furniture', 'TV unit with storage', 'Wall-mounted TV unit with drawers and back panel', 'nos', 85000],
  ['Furniture', 'Shoe rack cabinet', 'Full-height shoe cabinet with tilt-out shelves', 'rft', 7500],
  ['Furniture', 'King bed with side tables', 'Upholstered headboard, storage bed and two side tables', 'set', 120000],
  ['Furniture', 'Study table with shelves', 'Table with drawer unit and wall shelves', 'nos', 35000],
  ['Furniture', 'Office workstation (linear)', 'Linear workstation with partition and pedestal', 'nos', 38000],
  ['Kitchen', 'Kitchen base cabinet', 'Moisture-resistant board carcass, acrylic shutters', 'rft', 12000],
  ['Kitchen', 'Kitchen wall cabinet', 'Wall-hung cabinets with lift-up shutters', 'rft', 9000],
  ['Kitchen', 'Quartz countertop', '20mm quartz with edge polish', 'rft', 6500],
  ['Electrical', 'LED downlight 9W', 'Supply and fixing, warm white', 'nos', 1200],
  ['Electrical', 'LED strip light with driver', 'Cove/profile strip light including driver', 'rft', 350],
  ['Electrical', 'Decorative pendant light', 'Supply and installation', 'nos', 8500],
  ['Partition', 'Glass partition 12mm', 'Toughened glass with frosted film and patch fittings', 'sft', 1150],
  ['Partition', 'Gypsum partition wall', 'Double-side gypsum board on metal stud, painted', 'sft', 240],
  ['Design', 'Interior design and drawings', 'Concept, layout, working drawings and material board', 'sft', 60],
  ['Design', '3D visualization', 'Photo-realistic 3D view, per view', 'nos', 9000],
  ['Design', 'Site supervision', 'Design supervision, per month', 'month', 40000],
];
const SAMPLE_PURCHASES = [
  ['Boards', 'Gypsum board 12mm', '4 ft × 8 ft sheet', 'pcs', 650],
  ['Boards', 'GI channel and stud', 'Ceiling frame section', 'pcs', 180],
  ['Boards', 'MDF board 18mm', '4 ft × 8 ft sheet', 'sheet', 2900],
  ['Boards', 'Plywood 18mm commercial', '4 ft × 8 ft sheet', 'sheet', 3400],
  ['Boards', 'Laminate sheet 1mm', '4 ft × 8 ft sheet', 'sheet', 1600],
  ['Boards', 'Veneer sheet (teak)', '4 ft × 8 ft sheet', 'sheet', 2200],
  ['Hardware', 'Edge band tape 22mm', '', 'roll', 900],
  ['Hardware', 'Soft-close hinge', '', 'pcs', 280],
  ['Hardware', 'Telescopic drawer channel 18"', '', 'pair', 650],
  ['Hardware', 'Cabinet handle (SS)', '', 'pcs', 220],
  ['Hardware', 'Screws assorted', '', 'box', 450],
  ['Chemicals', 'Wood glue 5kg', '', 'tin', 2100],
  ['Paint', 'Wall putty 20kg', '', 'bag', 950],
  ['Paint', 'Plastic emulsion paint 18L', 'Premium interior', 'bucket', 8200],
  ['Paint', 'Primer 18L', '', 'bucket', 4500],
  ['Flooring', 'Homogeneous tile 24"×24"', '', 'sft', 145],
  ['Flooring', 'Tile adhesive 20kg', '', 'bag', 750],
  ['Civil', 'Cement 50kg', '', 'bag', 560],
  ['Civil', 'Sand (local)', '', 'cft', 45],
  ['Electrical', 'LED downlight 9W', '', 'pcs', 650],
  ['Electrical', 'Electrical wire 1.5 rm', '', 'coil', 3200],
  ['Labour', 'Carpenter (daily)', 'Per person per day', 'day', 1200],
  ['Labour', 'Painter (daily)', 'Per person per day', 'day', 1000],
  ['Labour', 'Mason (daily)', 'Per person per day', 'day', 1100],
  ['Labour', 'Electrician (daily)', 'Per person per day', 'day', 1200],
  ['Labour', 'Helper (daily)', 'Per person per day', 'day', 700],
  ['Transport', 'Pickup van hire', 'Within Dhaka', 'trip', 2500],
];
const SAMPLE_VENDORS = [
  ['Hatirpool Timber', 'Supplier', 'Mr. Salam', '+880 1711-430210', 'Hatirpool, Dhaka', 'Boards, veneer, timber'],
  ['Gypsum Point', 'Supplier', 'Rakib', '+880 1819-221144', 'Tejgaon, Dhaka', 'Gypsum boards and profiles'],
  ['Rahim Marble House', 'Supplier', 'Rahim', '+880 1552-700810', 'Hatirpool, Dhaka', 'Marble and granite'],
  ['Berger Dealer — Mirpur', 'Supplier', '', '+880 1670-312200', 'Mirpur 2, Dhaka', 'Paints'],
  ['Lumina Lights', 'Supplier', 'Shaon', '+880 1912-008811', 'Nawabpur, Dhaka', 'Lights and electrical'],
  ['Clear Glass Ltd.', 'Supplier', '', '+880 1714-556677', 'Tejgaon I/A', 'Glass partitions'],
  ['Floor Craft', 'Supplier', '', '+880 1755-121212', 'Gulshan 1', 'Carpet and flooring'],
  ['Acoustic Solutions', 'Supplier', '', '+880 1730-909090', 'Banani', 'Ceiling tiles'],
  ['Kader Woodworks', 'Labour', 'Abdul Kader', '+880 1813-445566', 'Mirpur 10, Dhaka', 'Carpentry team'],
  ['Karim Painting Team', 'Labour', 'Abdul Karim', '+880 1922-334455', 'Mohammadpur', 'Painting team'],
  ['Metro Furniture', 'Contractor', '', '+880 1711-909001', 'Badda', 'Furniture fabrication'],
  ['Power Line Engineering', 'Contractor', 'Eng. Hasan', '+880 1819-777666', 'Uttara', 'Electrical works'],
  ['Comfort Seating', 'Contractor', '', '+880 1678-121314', 'Rampura', 'Upholstery'],
  ['RenderLab BD', 'Service', '', '+880 1999-101010', 'Online', '3D rendering'],
  ['City Pickup Service', 'Transport', '', '+880 1911-232323', 'Dhaka', 'Material transport'],
  ['Staff', 'Other', '', '', '', 'Own staff costs'],
];
async function loadSample(kind) {
  if (kind === 'vendors') {
    if ((await db.one('SELECT COUNT(*) AS n FROM vendors')).n) bad('The vendor list is not empty');
    await db.batch(SAMPLE_VENDORS.map((v) => { const f = vendorFields({ name: v[0], type: v[1], contact_person: v[2], phone: v[3], address: v[4], notes: v[5] }); return { sql: 'INSERT INTO vendors (name, type, contact_person, phone, address, notes) VALUES (?,?,?,?,?,?)', args: [f.name, f.type, f.contact_person, f.phone, f.address, f.notes] }; }));
    return { ok: true };
  }
  kindOf(kind);
  if ((await db.one('SELECT COUNT(*) AS n FROM catalog_items WHERE kind = ?', kind)).n) bad('This list is not empty');
  const src = kind === 'product' ? SAMPLE_PRODUCTS : SAMPLE_PURCHASES;
  const pre = KINDS[kind].codePrefix + '-';
  await db.batch(src.map(([category, name, description, unit, rate], i) => ({
    sql: 'INSERT INTO catalog_items (kind, code, name, description, category, unit, rate) VALUES (?,?,?,?,?,?,?)',
    args: [kind, pre + String(i + 1).padStart(3, '0'), name, description, category, unit, rate],
  })));
  return { ok: true };
}

module.exports = {
  KINDS, catalog, vendors, importCatalog, importVendors, catalogTemplate, catalogExport, vendorTemplate, vendorExport, loadSample,
};
