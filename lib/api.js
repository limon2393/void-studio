'use strict';
// Business logic (async; works with the local SQLite file and the Turso cloud database).
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const storage = require('./storage');
const { xlsx, toCsv, parseCsv } = require('./files');
const { HttpError, bad, notFound, num, optNum, str, round2 } = require('./util');
const lists = require('./lists');

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const date = (v, required = false) => {
  const s = str(v, 10);
  if (!s) { if (required) bad('Date is required'); return ''; }
  if (!isDate(s)) bad('Dates must be in YYYY-MM-DD format');
  return s;
};
// "Today" in Bangladesh time, also when the server runs elsewhere (cloud).
const today = () => {
  const d = new Date(Date.now() + (process.env.TZ_OFFSET_MINUTES ? Number(process.env.TZ_OFFSET_MINUTES) : db.CLOUD ? 360 : -new Date().getTimezoneOffset()) * 60000);
  return d.toISOString().slice(0, 10);
};

// ---------------- financial helpers ----------------
const PROJECT_FIN_SQL = `
  SELECT p.*, c.name AS client_name, c.company AS client_company,
    COALESCE((SELECT SUM(amount) FROM payments WHERE project_id = p.id), 0) AS received,
    COALESCE((SELECT SUM(amount) FROM expenses WHERE project_id = p.id), 0) AS expenses,
    COALESCE((SELECT SUM(quantity * rate) FROM boq_items WHERE project_id = p.id), 0) AS boq_total
  FROM projects p LEFT JOIN clients c ON c.id = p.client_id`;

function withFin(p) {
  if (!p) return p;
  for (const k of ['received', 'expenses', 'boq_total', 'contract_value', 'budget', 'floor_area']) p[k] = Number(p[k]) || 0;
  p.received = round2(p.received);
  p.expenses = round2(p.expenses);
  p.boq_total = round2(p.boq_total);
  p.due = round2(p.contract_value - p.received);
  p.profit = round2(p.received - p.expenses);
  p.projected_profit = round2(p.contract_value - p.expenses);
  return p;
}

function docTotals(d) {
  const items = typeof d.items === 'string' ? JSON.parse(d.items || '[]') : d.items || [];
  const subtotal = round2(items.reduce((s, it) => s + num(it.quantity) * num(it.rate), 0));
  const total = round2(subtotal - num(d.discount));
  return { ...d, items, subtotal, total };
}
const exists = async (table, id) => !!(id && await db.one(`SELECT id FROM ${table} WHERE id = ?`, Number(id)));

// ---------------- clients ----------------
function clientFields(b) {
  const name = str(b.name, 200);
  if (!name) bad('Client name is required');
  return [name, str(b.company, 200), str(b.phone, 100), str(b.email, 200), str(b.address, 500), str(b.notes)];
}

const clients = {
  async list(q) {
    const s = `%${str(q.q, 100)}%`;
    return db.all(`SELECT c.*,
        (SELECT COUNT(*) FROM projects WHERE client_id = c.id) AS project_count,
        (SELECT COALESCE(SUM(contract_value),0) FROM projects WHERE client_id = c.id) AS total_value
      FROM clients c
      WHERE c.name LIKE ? OR c.company LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR c.address LIKE ?
      ORDER BY c.name COLLATE NOCASE`, s, s, s, s, s);
  },
  async get(id) {
    const c = (await db.one('SELECT * FROM clients WHERE id = ?', id)) || notFound('Client not found');
    c.projects = (await db.all(PROJECT_FIN_SQL + ' WHERE p.client_id = ? ORDER BY p.created_at DESC', id)).map(withFin);
    return c;
  },
  async create(b) {
    const r = await db.run('INSERT INTO clients (name, company, phone, email, address, notes) VALUES (?,?,?,?,?,?)', ...clientFields(b));
    return clients.get(r.lastInsertRowid);
  },
  async update(id, b) {
    const r = await db.run('UPDATE clients SET name=?, company=?, phone=?, email=?, address=?, notes=? WHERE id=?', ...clientFields(b), id);
    if (!r.changes) notFound('Client not found');
    return clients.get(id);
  },
  async remove(id) {
    const n = (await db.one('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?', id)).n;
    if (n) bad(`This client has ${n} project(s). Delete or reassign those projects first.`);
    const r = await db.run('DELETE FROM clients WHERE id = ?', id);
    if (!r.changes) notFound('Client not found');
    return { ok: true };
  },
};

// ---------------- projects ----------------
async function projectFields(b) {
  const name = str(b.name, 200);
  if (!name) bad('Project name is required');
  const clientId = b.client_id ? Number(b.client_id) : null;
  if (!clientId) bad('Please choose a client');
  if (!await exists('clients', clientId)) bad('Selected client does not exist');
  const stage = db.STAGES.includes(b.stage) ? b.stage : db.STAGES[0];
  const status = db.STATUSES.includes(b.status) ? b.status : 'Active';
  const area = num(b.floor_area);
  if (area < 0) bad('Floor area cannot be negative');
  return {
    name, client_id: clientId, address: str(b.address, 500), floor_area: area,
    area_unit: ['sft', 'sqm'].includes(b.area_unit) ? b.area_unit : 'sft',
    budget: num(b.budget), contract_value: num(b.contract_value),
    start_date: date(b.start_date), deadline: date(b.deadline), stage, status, notes: str(b.notes),
  };
}

const projects = {
  async list(q) {
    const where = []; const p = [];
    if (q.q) {
      const s = `%${str(q.q, 100)}%`;
      where.push('(p.name LIKE ? OR p.code LIKE ? OR p.address LIKE ? OR c.name LIKE ? OR c.company LIKE ?)');
      p.push(s, s, s, s, s);
    }
    if (q.stage) { where.push('p.stage = ?'); p.push(q.stage); }
    if (q.status) { where.push('p.status = ?'); p.push(q.status); }
    if (q.client_id) { where.push('p.client_id = ?'); p.push(Number(q.client_id)); }
    const sql = PROJECT_FIN_SQL + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY p.created_at DESC, p.id DESC';
    return (await db.all(sql, ...p)).map(withFin);
  },
  async get(id) {
    const p = withFin(await db.one(PROJECT_FIN_SQL + ' WHERE p.id = ?', id)) || notFound('Project not found');
    const [client, boq, pays, exps, docRows, files] = await Promise.all([
      db.one('SELECT * FROM clients WHERE id = ?', p.client_id),
      db.all('SELECT * FROM boq_items WHERE project_id = ? ORDER BY sort, id', id),
      db.all('SELECT * FROM payments WHERE project_id = ? ORDER BY date DESC, id DESC', id),
      db.all(`${EXP_SELECT} WHERE e.project_id = ? ORDER BY e.date DESC, e.id DESC`, id),
      db.all('SELECT * FROM docs WHERE project_id = ? ORDER BY date DESC, id DESC', id),
      db.all('SELECT * FROM files WHERE project_id = ? ORDER BY uploaded_at DESC, id DESC', id),
    ]);
    Object.assign(p, { client, boq, payments: pays, expense_list: exps, files });
    p.docs = docRows.map(docTotals).map((d) => { delete d.items; return d; });
    return p;
  },
  async create(b) {
    const f = await projectFields(b);
    const r = await db.tx(async () => {
      const code = await db.nextNumber('project', f.start_date || today());
      return db.run(`INSERT INTO projects (code, name, client_id, address, floor_area, area_unit, budget, contract_value, start_date, deadline, stage, status, notes)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, code, f.name, f.client_id, f.address, f.floor_area, f.area_unit, f.budget, f.contract_value, f.start_date, f.deadline, f.stage, f.status, f.notes);
    });
    return projects.get(r.lastInsertRowid);
  },
  async update(id, b) {
    const f = await projectFields(b);
    const r = await db.run(`UPDATE projects SET name=?, client_id=?, address=?, floor_area=?, area_unit=?, budget=?, contract_value=?, start_date=?, deadline=?, stage=?, status=?, notes=? WHERE id=?`,
      f.name, f.client_id, f.address, f.floor_area, f.area_unit, f.budget, f.contract_value, f.start_date, f.deadline, f.stage, f.status, f.notes, id);
    if (!r.changes) notFound('Project not found');
    return projects.get(id);
  },
  async setStage(id, b) {
    if (!db.STAGES.includes(b.stage)) bad('Unknown stage');
    const r = b.stage === 'Completed'
      ? await db.run("UPDATE projects SET stage = ?, status = 'Completed' WHERE id = ?", b.stage, id)
      : await db.run("UPDATE projects SET stage = ?, status = CASE WHEN status='Completed' THEN 'Active' ELSE status END WHERE id = ?", b.stage, id);
    if (!r.changes) notFound('Project not found');
    return projects.get(id);
  },
  async remove(id) {
    if (!await exists('projects', id)) notFound('Project not found');
    const files = await db.all('SELECT stored_name FROM files WHERE project_id = ?', id);
    await db.batch(['files', 'docs', 'expenses', 'payments', 'boq_items'].map((t) => ({ sql: `DELETE FROM ${t} WHERE project_id = ?`, args: [id] }))
      .concat([{ sql: 'DELETE FROM projects WHERE id = ?', args: [id] }]));
    await storage.removeMany(files.map((f) => f.stored_name));
    return { ok: true };
  },
  // Replace the whole BOQ in one save.
  async saveBoq(id, b) {
    if (!await exists('projects', id)) notFound('Project not found');
    const items = Array.isArray(b.items) ? b.items : bad('items must be a list');
    const stmts = [{ sql: 'DELETE FROM boq_items WHERE project_id = ?', args: [id] }];
    items.forEach((it, i) => {
      const desc = str(it.description, 1000);
      if (!desc && !num(it.quantity) && !num(it.rate)) return; // skip blank rows
      const nos = num(it.nos, 1) || 1;
      const L = optNum(it.length); const W = optNum(it.width); const H = optNum(it.height);
      const dims = [L, W, H].filter((x) => x !== null && x !== 0);
      // Quantity = Nos × L × W × H (only the measurements entered); otherwise use typed quantity.
      const qty = dims.length ? round2(nos * dims.reduce((a, x) => a * x, 1)) : round2(num(it.quantity));
      stmts.push({
        sql: `INSERT INTO boq_items (project_id, sort, section, description, details, unit, nos, length, width, height, quantity, rate) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: [id, i, str(it.section, 200), desc, str(it.details, 2000), str(it.unit, 30), nos, L, W, H, qty, num(it.rate)],
      });
    });
    await db.batch(stmts);
    return projects.get(id);
  },
};

// ---------------- payments & expenses ----------------
const PAYMENT_TYPES = ['Advance', 'Installment', 'Final', 'Other'];
async function paymentFields(b) {
  const pid = Number(b.project_id);
  if (!pid || !await exists('projects', pid)) bad('Please choose a project');
  const amount = num(b.amount);
  if (amount <= 0) bad('Amount must be greater than zero');
  return [pid, date(b.date, true), amount, PAYMENT_TYPES.includes(b.type) ? b.type : 'Installment', str(b.method, 100), str(b.reference, 200), str(b.notes)];
}
// Expense = one purchased item (or a lump-sum cost) on a project.
// Amount = Qty × Unit price when both are given; otherwise the typed amount.
async function expenseFields(b) {
  const pid = Number(b.project_id);
  if (!pid || !await exists('projects', pid)) bad('Please choose a project');
  const description = str(b.description, 500);
  if (!description) bad('Item / description is required');
  const quantity = optNum(b.quantity);
  const rate = optNum(b.rate);
  if (quantity !== null && quantity < 0) bad('Quantity cannot be negative');
  if (rate !== null && rate < 0) bad('Price cannot be negative');
  const amount = quantity !== null && rate !== null && quantity > 0 ? round2(quantity * rate) : round2(num(b.amount));
  if (amount <= 0) bad(`Enter a quantity and price (or an amount) for "${description}"`);
  let vendor = null;
  if (b.vendor_id) vendor = await db.one('SELECT * FROM vendors WHERE id = ?', Number(b.vendor_id));
  if (!vendor && (b.vendor_name || b.paid_to)) vendor = await lists.vendors.findByName(b.vendor_name || b.paid_to);
  const itemId = b.item_id && await db.one("SELECT id FROM catalog_items WHERE id = ? AND kind = 'purchase'", Number(b.item_id)) ? Number(b.item_id) : null;
  return {
    project_id: pid, date: date(b.date, true), description,
    paid_to: vendor ? vendor.name : str(b.vendor_name || b.paid_to, 200),
    amount, item_id: itemId, vendor_id: vendor ? vendor.id : null,
    unit: str(b.unit, 30), quantity, rate, reference: str(b.reference, 200), pay_method: str(b.pay_method, 50),
  };
}
const EXP_COLS = ['project_id', 'date', 'description', 'paid_to', 'amount', 'item_id', 'vendor_id', 'unit', 'quantity', 'rate', 'reference', 'pay_method'];

// Creates vendors / purchase items typed in an expense that are not in the lists yet,
// and saves an edited price back to the Purchase List when asked.
async function linkToLists(line, header) {
  const out = { ...line };
  const vendorName = str(header.vendor_name || header.paid_to, 200);
  if (header.vendor_id && await exists('vendors', header.vendor_id)) out.vendor_id = Number(header.vendor_id);
  else if (vendorName) {
    const v = await lists.vendors.findByName(vendorName);
    if (v) out.vendor_id = v.id;
    else if (header.save_new) out.vendor_id = (await lists.vendors.create({ name: vendorName, type: header.vendor_type || 'Supplier' })).id;
    out.vendor_name = vendorName;
  }
  const name = str(line.description, 300);
  if (!out.item_id && name) {
    const it = await lists.catalog.findByName('purchase', name);
    if (it) out.item_id = it.id;
    else if (header.save_new && num(line.rate) > 0) {
      out.item_id = (await lists.catalog.create({ kind: 'purchase', name, unit: line.unit, rate: line.rate, category: header.vendor_type === 'Labour' ? 'Labour' : '' })).id;
    }
  }
  if (line.update_price && out.item_id && optNum(line.rate) !== null && num(line.rate) > 0) await lists.catalog.setRate(out.item_id, num(line.rate), str(line.unit, 30));
  return out;
}

const PAY_SELECT = `SELECT pay.*, p.name AS project_name, p.code AS project_code, c.name AS client_name
  FROM payments pay JOIN projects p ON p.id = pay.project_id LEFT JOIN clients c ON c.id = p.client_id`;
const payments = {
  async list(q) {
    const where = []; const p = [];
    if (q.project_id) { where.push('pay.project_id = ?'); p.push(Number(q.project_id)); }
    if (q.from) { where.push('pay.date >= ?'); p.push(q.from); }
    if (q.to) { where.push('pay.date <= ?'); p.push(q.to); }
    const [rows, pre] = await Promise.all([db.all(`${PAY_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY pay.date DESC, pay.id DESC`, ...p), docPrefix()]);
    for (const r of rows) r.receipt_no = slipNo(pre, 'MR', r.date, r.id);
    return rows;
  },
  async create(b) {
    const r = await db.run('INSERT INTO payments (project_id, date, amount, type, method, reference, notes) VALUES (?,?,?,?,?,?,?)', ...await paymentFields(b));
    return db.one('SELECT * FROM payments WHERE id = ?', r.lastInsertRowid);
  },
  async update(id, b) {
    const r = await db.run('UPDATE payments SET project_id=?, date=?, amount=?, type=?, method=?, reference=?, notes=? WHERE id=?', ...await paymentFields(b), id);
    if (!r.changes) notFound();
    return db.one('SELECT * FROM payments WHERE id = ?', id);
  },
  async remove(id) { if (!(await db.run('DELETE FROM payments WHERE id = ?', id)).changes) notFound(); return { ok: true }; },
};

const EXP_SELECT = `SELECT e.*, p.name AS project_name, p.code AS project_code, v.type AS vendor_type, ci.rate AS list_rate
  FROM expenses e JOIN projects p ON p.id = e.project_id LEFT JOIN vendors v ON v.id = e.vendor_id LEFT JOIN catalog_items ci ON ci.id = e.item_id`;
const expenses = {
  async list(q) {
    const where = []; const p = [];
    if (q.project_id) { where.push('e.project_id = ?'); p.push(Number(q.project_id)); }
    if (q.vendor_id) { where.push('e.vendor_id = ?'); p.push(Number(q.vendor_id)); }
    if (q.vendor_type) { where.push('v.type = ?'); p.push(q.vendor_type); }
    if (q.from) { where.push('e.date >= ?'); p.push(q.from); }
    if (q.to) { where.push('e.date <= ?'); p.push(q.to); }
    if (q.q) { const s = `%${str(q.q, 100)}%`; where.push('(e.description LIKE ? OR e.paid_to LIKE ? OR e.reference LIKE ?)'); p.push(s, s, s); }
    return db.all(`${EXP_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.date DESC, e.id DESC`, ...p);
  },
  async get(id) { return (await db.one(EXP_SELECT + ' WHERE e.id = ?', id)) || notFound('Expense not found'); },
  async create(b) {
    const f = await expenseFields(b);
    const cols = [...EXP_COLS, 'batch'];
    f.batch = str(b.batch, 40);
    const r = await db.run(`INSERT INTO expenses (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((k) => f[k]));
    return expenses.get(r.lastInsertRowid);
  },
  async update(id, b) {
    if (!await exists('expenses', id)) notFound('Expense not found');
    await db.tx(async () => {
      const f = await expenseFields(await linkToLists(b, b));
      await db.run(`UPDATE expenses SET ${EXP_COLS.map((k) => k + '=?').join(', ')} WHERE id = ?`, ...EXP_COLS.map((k) => f[k]), id);
    });
    return expenses.get(id);
  },
  // One supplier bill with several items → one expense row per item.
  async createBatch(b) {
    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l) => str(l.description) || num(l.amount) || num(l.rate));
    if (!lines.length) bad('Add at least one item');
    if (!await exists('projects', b.project_id)) bad('Please choose a project');
    date(b.date, true);
    const created = [];
    const batch = crypto.randomBytes(8).toString('hex');
    await db.tx(async () => {
      const errors = [];
      for (const [i, l] of lines.entries()) {
        try {
          const linked = await linkToLists(l, b);
          created.push(await expenses.create({ ...linked, project_id: b.project_id, date: b.date, reference: b.reference, pay_method: b.pay_method, batch, vendor_id: linked.vendor_id, vendor_name: linked.vendor_name }));
        } catch (e) { errors.push(`Line ${i + 1}: ${e.message}`); }
      }
      if (errors.length) throw new HttpError(400, errors.join('\n'));
    });
    return { created: created.length, total: round2(created.reduce((s, e) => s + e.amount, 0)), items: created };
  },
  async remove(id) { if (!(await db.run('DELETE FROM expenses WHERE id = ?', id)).changes) notFound(); return { ok: true }; },
};

// ---------------- money receipts & payment vouchers ----------------
// Numbers come from the record id, so they never change: VIS-MR-2026-0012 (receipt), VIS-PV-2026-0040 (voucher).
const docPrefix = async () => ((await db.getSettings()).doc_prefix || 'VIS').trim() || 'VIS';
const slipNo = (pre, tag, d, id) => `${pre}-${tag}-${String(d || '').slice(0, 4)}-${String(id).padStart(4, '0')}`;

// The other lines saved with this expense as one supplier bill.
async function billLines(e) {
  if (e.batch) return db.all(EXP_SELECT + ' WHERE e.batch = ? ORDER BY e.id', e.batch);
  // older entries (saved before bills were grouped): same project, date, vendor and bill no.
  if (e.paid_to && e.reference) return db.all(EXP_SELECT + ' WHERE e.project_id = ? AND e.date = ? AND e.paid_to = ? AND e.reference = ? ORDER BY e.id', e.project_id, e.date, e.paid_to, e.reference);
  return [e];
}

const slips = {
  async receipt(id) {
    const payment = (await db.one(PAY_SELECT + ' WHERE pay.id = ?', id)) || notFound('Payment not found');
    const project = withFin(await db.one(PROJECT_FIN_SQL + ' WHERE p.id = ?', payment.project_id));
    const [client, settings, upto, pre] = await Promise.all([
      db.one('SELECT * FROM clients WHERE id = ?', project.client_id),
      db.getSettings(),
      // everything this client had paid on the project up to and including this payment
      db.one('SELECT COALESCE(SUM(amount), 0) AS t, COUNT(*) AS n FROM payments WHERE project_id = ? AND (date < ? OR (date = ? AND id <= ?))', payment.project_id, payment.date, payment.date, id),
      docPrefix(),
    ]);
    const receivedToDate = round2(upto.t);
    return {
      kind: 'receipt', number: slipNo(pre, 'MR', payment.date, id), payment, project, client: client || {}, settings,
      received_to_date: receivedToDate, balance: round2(project.contract_value - receivedToDate), payment_count: upto.n,
    };
  },
  async voucher(id, onlyThis) {
    const e = (await db.one(EXP_SELECT + ' WHERE e.id = ?', id)) || notFound('Expense not found');
    const bill = await billLines(e);
    const lines = onlyThis ? [e] : bill;
    const [project, vendor, settings, pre] = await Promise.all([
      db.one(PROJECT_FIN_SQL + ' WHERE p.id = ?', e.project_id).then(withFin),
      e.vendor_id ? db.one('SELECT * FROM vendors WHERE id = ?', e.vendor_id) : null,
      db.getSettings(),
      docPrefix(),
    ]);
    const client = project && project.client_id ? await db.one('SELECT * FROM clients WHERE id = ?', project.client_id) : null;
    const billNo = slipNo(pre, 'PV', e.date, Math.min(...bill.map((x) => x.id)));
    const methods = [...new Set(lines.map((x) => x.pay_method).filter(Boolean))];
    return {
      kind: 'voucher',
      number: onlyThis && bill.length > 1 ? `${billNo}/${bill.findIndex((x) => x.id === e.id) + 1}` : billNo,
      date: e.date, reference: e.reference, pay_method: methods.join(', '),
      vendor: vendor || { name: e.paid_to, type: e.vendor_type || '' },
      project, client: client || {}, settings, lines,
      total: round2(lines.reduce((s, x) => s + x.amount, 0)),
      bill_size: bill.length, only_this: !!onlyThis && bill.length > 1, expense_id: e.id,
    };
  },
};

// ---------------- quotations & invoices ----------------
function cleanItems(items) {
  if (!Array.isArray(items)) bad('items must be a list');
  return items
    .map((it) => ({
      section: str(it.section, 200), description: str(it.description, 1000), details: str(it.details, 2000), unit: str(it.unit, 30),
      quantity: round2(num(it.quantity)), rate: round2(num(it.rate)),
    }))
    .filter((it) => it.description || it.quantity || it.rate);
}

const docs = {
  async list(q) {
    const where = []; const p = [];
    if (q.type) { where.push('d.type = ?'); p.push(q.type); }
    if (q.project_id) { where.push('d.project_id = ?'); p.push(Number(q.project_id)); }
    return (await db.all(`SELECT d.*, p.name AS project_name, p.code AS project_code, c.name AS client_name
      FROM docs d JOIN projects p ON p.id = d.project_id LEFT JOIN clients c ON c.id = p.client_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY d.date DESC, d.id DESC`, ...p))
      .map(docTotals).map((d) => { delete d.items; return d; });
  },
  async get(id) {
    const d = (await db.one('SELECT * FROM docs WHERE id = ?', id)) || notFound('Document not found');
    const out = docTotals(d);
    out.project = withFin(await db.one(PROJECT_FIN_SQL + ' WHERE p.id = ?', d.project_id));
    const [client, pays, settings] = await Promise.all([
      db.one('SELECT * FROM clients WHERE id = ?', out.project.client_id),
      db.all('SELECT * FROM payments WHERE project_id = ? AND date <= ? ORDER BY date', d.project_id, d.date),
      db.getSettings(),
    ]);
    Object.assign(out, { client, payments: pays, settings });
    return out;
  },
  async create(b) {
    const type = b.type === 'invoice' ? 'invoice' : b.type === 'quotation' ? 'quotation' : bad('type must be quotation or invoice');
    const pid = Number(b.project_id);
    const proj = (await db.one('SELECT * FROM projects WHERE id = ?', pid)) || bad('Please choose a project');
    const d = date(b.date) || today();
    let items = [];
    const source = b.source || (type === 'quotation' ? 'boq' : 'blank');
    if (source === 'boq') {
      items = await db.all('SELECT section, description, details, unit, quantity, rate FROM boq_items WHERE project_id = ? ORDER BY sort, id', pid);
    } else if (/^doc:\d+$/.test(source)) {
      const src = (await db.one('SELECT items FROM docs WHERE id = ? AND project_id = ?', Number(source.slice(4)), pid)) || bad('Source document not found');
      items = JSON.parse(src.items || '[]');
    } else if (Array.isArray(b.items)) {
      items = b.items;
    }
    items = cleanItems(items);
    const settings = await db.getSettings();
    let valid = '';
    if (type === 'quotation') {
      const days = parseInt(settings.quotation_validity_days, 10) || 30;
      const v = new Date(d + 'T00:00:00Z'); v.setUTCDate(v.getUTCDate() + days);
      valid = v.toISOString().slice(0, 10);
    }
    const r = await db.tx(async () => {
      const number = await db.nextNumber(type, d);
      return db.run('INSERT INTO docs (type, number, project_id, date, valid_until, discount, items, notes, status) VALUES (?,?,?,?,?,?,?,?,?)',
        type, number, proj.id, d, valid, num(b.discount), JSON.stringify(items), str(b.notes), 'Draft');
    });
    return docs.get(r.lastInsertRowid);
  },
  async update(id, b) {
    const cur = (await db.one('SELECT * FROM docs WHERE id = ?', id)) || notFound('Document not found');
    const statuses = cur.type === 'quotation' ? ['Draft', 'Sent', 'Accepted', 'Rejected'] : ['Draft', 'Sent', 'Paid', 'Cancelled'];
    const items = b.items !== undefined ? cleanItems(b.items) : JSON.parse(cur.items);
    const discount = b.discount !== undefined ? num(b.discount) : cur.discount;
    const subtotal = items.reduce((s, it) => s + it.quantity * it.rate, 0);
    if (discount < 0) bad('Discount cannot be negative');
    if (discount > subtotal + 0.001) bad('Discount cannot be more than the subtotal');
    await db.run('UPDATE docs SET date=?, valid_until=?, discount=?, items=?, notes=?, status=? WHERE id=?',
      b.date !== undefined ? date(b.date, true) : cur.date,
      b.valid_until !== undefined ? date(b.valid_until) : cur.valid_until,
      discount, JSON.stringify(items),
      b.notes !== undefined ? str(b.notes) : cur.notes,
      statuses.includes(b.status) ? b.status : cur.status, id);
    // Accepting a quotation sets the project's contract value to the quotation total.
    if (cur.type === 'quotation' && b.status === 'Accepted' && cur.status !== 'Accepted') {
      await db.run('UPDATE projects SET contract_value = ? WHERE id = ?', round2(subtotal - discount), cur.project_id);
    }
    return docs.get(id);
  },
  async remove(id) { if (!(await db.run('DELETE FROM docs WHERE id = ?', id)).changes) notFound(); return { ok: true }; },
};

// ---------------- files ----------------
const FILE_CATEGORIES = ['Drawing', '3D Image', 'Document', 'Site Photo'];
const filesApi = {
  // Record a file that is already in storage (local folder or cloud Blob).
  async register(projectId, { stored, name, size, category, notes, mime }) {
    if (!await exists('projects', projectId)) { await storage.removeMany([stored]); notFound('Project not found'); }
    const original = path.basename(str(name, 255)) || 'file';
    const r = await db.run('INSERT INTO files (project_id, category, original_name, stored_name, size, mime, notes) VALUES (?,?,?,?,?,?,?)',
      projectId, FILE_CATEGORIES.includes(category) ? category : 'Document', original, stored, Number(size) || 0, mime || storage.mimeOf(original), str(notes, 500));
    return db.one('SELECT * FROM files WHERE id = ?', r.lastInsertRowid);
  },
  async get(id) { return (await db.one('SELECT * FROM files WHERE id = ?', id)) || notFound('File not found'); },
  async update(id, b) {
    const r = await db.run('UPDATE files SET category = ?, notes = ? WHERE id = ?', FILE_CATEGORIES.includes(b.category) ? b.category : 'Document', str(b.notes, 500), id);
    if (!r.changes) notFound();
    return db.one('SELECT * FROM files WHERE id = ?', id);
  },
  async remove(id) {
    const f = (await db.one('SELECT * FROM files WHERE id = ?', id)) || notFound();
    await db.run('DELETE FROM files WHERE id = ?', id);
    await storage.removeMany([f.stored_name]);
    return { ok: true };
  },
};

// ---------------- dashboard ----------------
async function dashboard() {
  const t = today();
  const [ps, nClients, incRows, outRows, recentPayments] = await Promise.all([
    db.all(PROJECT_FIN_SQL),
    db.one('SELECT COUNT(*) AS n FROM clients'),
    db.all('SELECT substr(date,1,7) AS m, SUM(amount) AS t FROM payments GROUP BY m'),
    db.all('SELECT substr(date,1,7) AS m, SUM(amount) AS t FROM expenses GROUP BY m'),
    db.all(`${PAY_SELECT} ORDER BY pay.date DESC, pay.id DESC LIMIT 6`),
  ]);
  ps.forEach(withFin);
  const live = ps.filter((p) => p.status !== 'Cancelled');
  const sum = (arr, k) => round2(arr.reduce((s, x) => s + (x[k] || 0), 0));
  const totals = {
    projects: ps.length,
    active: ps.filter((p) => p.status === 'Active').length,
    clients: nClients.n,
    contract_value: sum(live, 'contract_value'),
    received: sum(ps, 'received'),
    expenses: sum(ps, 'expenses'),
    receivables: round2(live.reduce((s, p) => s + Math.max(p.due, 0), 0)),
  };
  totals.profit = round2(totals.received - totals.expenses);
  totals.projected_profit = round2(totals.contract_value - totals.expenses);

  // Last 12 months: money in vs money out
  const months = [];
  const [y0, m0] = t.split('-').map(Number);
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(y0, m0 - 1 - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  const inc = Object.fromEntries(incRows.map((r) => [r.m, r.t]));
  const out = Object.fromEntries(outRows.map((r) => [r.m, r.t]));
  const monthly = months.map((m) => ({ month: m, received: round2(inc[m] || 0), expenses: round2(out[m] || 0) }));

  const stages = db.STAGES.map((s) => ({
    stage: s,
    count: ps.filter((p) => p.stage === s && p.status !== 'Cancelled').length,
    value: sum(live.filter((p) => p.stage === s), 'contract_value'),
  }));
  const deadlines = ps
    .filter((p) => p.deadline && p.status === 'Active')
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .slice(0, 6)
    .map((p) => ({ id: p.id, name: p.name, code: p.code, client_name: p.client_name, deadline: p.deadline, stage: p.stage, overdue: p.deadline < t }));
  const receivables = live.filter((p) => p.due > 0).sort((a, b) => b.due - a.due).slice(0, 6)
    .map((p) => ({ id: p.id, name: p.name, client_name: p.client_name, contract_value: p.contract_value, received: p.received, due: p.due }));
  return { totals, monthly, stages, deadlines, receivables, recentPayments, today: t };
}

// ---------------- export / import ----------------
const EXPORTS = {
  clients: async () => ({
    columns: ['id', 'name', 'company', 'phone', 'email', 'address', 'notes', 'created_at'],
    rows: (await db.all('SELECT * FROM clients ORDER BY id')).map((r) => [r.id, r.name, r.company, r.phone, r.email, r.address, r.notes, r.created_at]),
  }),
  projects: async () => ({
    columns: ['id', 'code', 'name', 'client_id', 'client_name', 'address', 'floor_area', 'area_unit', 'budget', 'contract_value', 'received', 'due', 'expenses', 'start_date', 'deadline', 'stage', 'status', 'notes'],
    rows: (await db.all(PROJECT_FIN_SQL + ' ORDER BY p.id')).map(withFin).map((r) => [r.id, r.code, r.name, r.client_id, r.client_name, r.address, r.floor_area, r.area_unit, r.budget, r.contract_value, r.received, r.due, r.expenses, r.start_date, r.deadline, r.stage, r.status, r.notes]),
  }),
  payments: async () => ({
    columns: ['id', 'project_id', 'project_code', 'project_name', 'date', 'amount', 'type', 'method', 'reference', 'notes'],
    rows: (await payments.list({})).reverse().map((r) => [r.id, r.project_id, r.project_code, r.project_name, r.date, r.amount, r.type, r.method, r.reference, r.notes]),
  }),
  expenses: async () => ({
    columns: ['id', 'project_id', 'project_code', 'project_name', 'date', 'description', 'paid_to', 'vendor_type', 'unit', 'quantity', 'rate', 'amount', 'reference'],
    rows: (await expenses.list({})).reverse().map((r) => [r.id, r.project_id, r.project_code, r.project_name, r.date, r.description, r.paid_to, r.vendor_type, r.unit, r.quantity, r.rate, r.amount, r.reference]),
  }),
  boq: async () => ({
    columns: ['id', 'project_id', 'project_code', 'room_area', 'item_name', 'description', 'unit', 'nos', 'length', 'width', 'height', 'quantity', 'rate', 'amount'],
    rows: (await db.all('SELECT b.*, p.code FROM boq_items b JOIN projects p ON p.id = b.project_id ORDER BY b.project_id, b.sort, b.id'))
      .map((r) => [r.id, r.project_id, r.code, r.section, r.description, r.details, r.unit, r.nos, r.length, r.width, r.height, r.quantity, r.rate, round2(r.quantity * r.rate)]),
  }),
  documents: async () => ({
    columns: ['id', 'type', 'number', 'project_code', 'project_name', 'client_name', 'date', 'subtotal', 'discount', 'total', 'status'],
    rows: (await docs.list({})).reverse().map((r) => [r.id, r.type, r.number, r.project_code, r.project_name, r.client_name, r.date, r.subtotal, r.discount, r.total, r.status]),
  }),
};

async function exportCsv(table) {
  const fn = EXPORTS[table] || notFound('Unknown table');
  const { columns, rows } = await fn();
  return toCsv(columns, rows);
}
async function exportXlsx() {
  const sheets = [];
  for (const [name, fn] of Object.entries(EXPORTS)) sheets.push({ name: name[0].toUpperCase() + name.slice(1), ...await fn() });
  return xlsx(sheets);
}

// Import CSV. Rows with an id that already exists are updated; others are added.
async function importCsv(table, text) {
  const rows = parseCsv(text);
  if (!rows.length) bad('The file has no data rows');
  let added = 0; let updated = 0;
  const findProject = async (r) => {
    if (r.project_id && await exists('projects', r.project_id)) return Number(r.project_id);
    if (r.project_code) { const p = await db.one('SELECT id FROM projects WHERE code = ?', r.project_code); if (p) return p.id; }
    if (r.project_name) { const p = await db.one('SELECT id FROM projects WHERE name = ? COLLATE NOCASE', r.project_name); if (p) return p.id; }
    return null;
  };
  await db.tx(async () => {
    const errors = [];
    for (const [i, r] of rows.entries()) {
      try {
        const id = r.id ? Number(r.id) : null;
        if (table === 'clients') {
          const ex = id && await db.one('SELECT * FROM clients WHERE id = ?', id);
          if (ex) { await clients.update(id, { ...ex, ...r }); updated++; } else { await clients.create(r); added++; }
        } else if (table === 'projects') {
          const ex = id && await db.one('SELECT * FROM projects WHERE id = ?', id);
          let cid = r.client_id && await exists('clients', r.client_id) ? Number(r.client_id) : null;
          if (!cid && r.client_name) {
            const c = await db.one('SELECT id FROM clients WHERE name = ? COLLATE NOCASE', r.client_name);
            cid = c ? c.id : (await clients.create({ name: r.client_name })).id;
          }
          if (!cid && ex) cid = ex.client_id;
          // Only columns present in the file are changed; everything else is kept.
          if (ex) { await projects.update(id, { ...ex, ...r, client_id: cid }); updated++; } else { await projects.create({ ...r, client_id: cid }); added++; }
        } else if (table === 'payments' || table === 'expenses') {
          const mod = table === 'payments' ? payments : expenses;
          const ex = id && await db.one(`SELECT * FROM ${table} WHERE id = ?`, id);
          if (ex) { await mod.update(id, { ...ex, ...r, project_id: (await findProject(r)) || ex.project_id }); updated++; } else { await mod.create({ ...r, project_id: await findProject(r) }); added++; }
        } else bad('Import supports clients, projects, payments and expenses');
      } catch (e) {
        errors.push(`Row ${i + 2}: ${e.message}`);
      }
    }
    if (errors.length) throw new HttpError(400, 'Nothing was imported because some rows have problems:\n' + errors.slice(0, 15).join('\n') + (errors.length > 15 ? `\n…and ${errors.length - 15} more` : ''));
  });
  return { added, updated };
}

// ---------------- settings & reset ----------------
const SETTING_KEYS = ['print_signature', 'company_name', 'tagline', 'address', 'phone', 'email', 'website', 'doc_prefix', 'terms', 'bank_details', 'quotation_validity_days', 'backup_keep'];
async function saveSettings(b) {
  for (const k of SETTING_KEYS) if (b[k] !== undefined) await db.setSetting(k, str(b[k], 5000));
  return db.getSettings();
}

// Wipe all business data (used to clear sample data). The caller makes a backup first.
async function eraseAll(opts = {}) {
  const stored = (await db.all('SELECT stored_name FROM files')).map((f) => f.stored_name);
  const tables = ['files', 'docs', 'expenses', 'payments', 'boq_items', 'projects', 'clients'].concat(opts.lists ? ['catalog_items', 'vendors'] : []);
  await db.batch(tables.map((t) => ({ sql: `DELETE FROM ${t}`, args: [] }))
    .concat([{ sql: `DELETE FROM sqlite_sequence WHERE name IN (${tables.map(() => '?').join(',')})`, args: tables }])
    .concat([{ sql: "INSERT INTO settings (key, value) VALUES ('sample_data','0') ON CONFLICT(key) DO UPDATE SET value='0'", args: [] }]));
  await storage.removeMany(stored);
  return { ok: true };
}

module.exports = {
  HttpError, clients, projects, payments, expenses, docs, slips, files: filesApi, dashboard, lists,
  exportCsv, exportXlsx, importCsv, saveSettings, eraseAll, FILE_CATEGORIES, PAYMENT_TYPES, today, crypto,
};
