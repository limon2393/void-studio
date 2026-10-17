'use strict';
// Table definitions shared by the local (SQLite file) and cloud (Turso) databases.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    company TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    email TEXT DEFAULT '',
    address TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE,
    name TEXT NOT NULL,
    client_id INTEGER REFERENCES clients(id),
    address TEXT DEFAULT '',
    floor_area REAL DEFAULT 0,
    area_unit TEXT DEFAULT 'sft',
    budget REAL DEFAULT 0,
    contract_value REAL DEFAULT 0,
    start_date TEXT DEFAULT '',
    deadline TEXT DEFAULT '',
    stage TEXT DEFAULT 'Planning & Design',
    status TEXT DEFAULT 'Active',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS boq_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    sort INTEGER DEFAULT 0,
    section TEXT DEFAULT '',
    description TEXT DEFAULT '',
    unit TEXT DEFAULT '',
    nos REAL DEFAULT 1,
    length REAL,
    width REAL,
    height REAL,
    quantity REAL DEFAULT 0,
    rate REAL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    type TEXT DEFAULT 'Installment',
    method TEXT DEFAULT '',
    reference TEXT DEFAULT '',
    notes TEXT DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    description TEXT DEFAULT '',
    paid_to TEXT DEFAULT '',
    amount REAL NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK (type IN ('quotation','invoice')),
    number TEXT UNIQUE,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    valid_until TEXT DEFAULT '',
    discount REAL DEFAULT 0,
    items TEXT DEFAULT '[]',
    notes TEXT DEFAULT '',
    status TEXT DEFAULT 'Draft',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    category TEXT DEFAULT 'Document',
    original_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    size INTEGER DEFAULT 0,
    mime TEXT DEFAULT 'application/octet-stream',
    notes TEXT DEFAULT '',
    uploaded_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS catalog_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK (kind IN ('product','purchase')),
    code TEXT DEFAULT '',
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT DEFAULT '',
    unit TEXT DEFAULT '',
    rate REAL DEFAULT 0,
    notes TEXT DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
  `CREATE TABLE IF NOT EXISTS vendors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'Supplier',
    contact_person TEXT DEFAULT '',
    phone TEXT DEFAULT '',
    address TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now','localtime'))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_catalog_kind ON catalog_items(kind, name)',
  'CREATE INDEX IF NOT EXISTS idx_vendors_name ON vendors(name)',
  'CREATE INDEX IF NOT EXISTS idx_projects_client ON projects(client_id)',
  'CREATE INDEX IF NOT EXISTS idx_payments_project ON payments(project_id)',
  'CREATE INDEX IF NOT EXISTS idx_expenses_project ON expenses(project_id)',
  'CREATE INDEX IF NOT EXISTS idx_docs_project ON docs(project_id)',
  'CREATE INDEX IF NOT EXISTS idx_files_project ON files(project_id)',
  'CREATE INDEX IF NOT EXISTS idx_boq_project ON boq_items(project_id)',
];

// Columns added after version 1 (older databases are upgraded in place).
const ADDED_COLUMNS = {
  expenses: [
    ['item_id', 'INTEGER REFERENCES catalog_items(id) ON DELETE SET NULL'],
    ['vendor_id', 'INTEGER REFERENCES vendors(id) ON DELETE SET NULL'],
    ['unit', "TEXT DEFAULT ''"],
    ['quantity', 'REAL'],
    ['rate', 'REAL'],
    ['reference', "TEXT DEFAULT ''"],
    ['pay_method', "TEXT DEFAULT ''"], // how the vendor was paid (Cash, Bank transfer, bKash …)
    ['batch', "TEXT DEFAULT ''"], // lines saved together as one supplier bill share a batch key
  ],
  boq_items: [['details', "TEXT DEFAULT ''"]],
};
const AFTER_MIGRATION = ['CREATE INDEX IF NOT EXISTS idx_expenses_vendor ON expenses(vendor_id)'];

// Business tables in an order that respects references (parents first).
const TABLES = ['clients', 'projects', 'boq_items', 'payments', 'catalog_items', 'vendors', 'expenses', 'docs', 'files', 'settings'];

const DEFAULT_SETTINGS = {
  company_name: 'VOID INTERIOR STUDIO',
  tagline: 'Architecture & Interior Design',
  address: 'Dhaka, Bangladesh',
  phone: '',
  email: '',
  website: '',
  logo: '',
  doc_prefix: 'VIS',
  terms: 'Terms and conditions will be updated.',
  bank_details: 'Bank details will be updated.',
  quotation_validity_days: '30',
  backup_keep: '30',
};

// Apply schema + upgrades to a synchronous node:sqlite database (local file, backup files).
function applySync(d) {
  for (const s of SCHEMA) d.exec(s);
  for (const [table, cols] of Object.entries(ADDED_COLUMNS)) {
    const have = d.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    for (const [name, def] of cols) if (!have.includes(name)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
  }
  for (const s of AFTER_MIGRATION) d.exec(s);
  const ins = d.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
}

module.exports = { SCHEMA, ADDED_COLUMNS, AFTER_MIGRATION, TABLES, DEFAULT_SETTINGS, applySync };
