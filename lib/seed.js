'use strict';
// Sample data so the software can be tried before real client information is entered.
// Remove it any time from Settings → "Clear all data".
const fs = require('fs');
const path = require('path');
const db = require('./db');

function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function daysFromNow(n) { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); }

function sampleSvg(title, sub, kind) {
  const lines = kind === 'plan'
    ? '<rect x="80" y="80" width="640" height="380" fill="none" stroke="#c9a24a" stroke-width="6"/><line x1="380" y1="80" x2="380" y2="300" stroke="#c9a24a" stroke-width="4"/><line x1="80" y1="300" x2="560" y2="300" stroke="#c9a24a" stroke-width="4"/><line x1="560" y1="300" x2="560" y2="460" stroke="#c9a24a" stroke-width="4"/><path d="M380 250 A50 50 0 0 1 430 300" fill="none" stroke="#8a7a55" stroke-width="2"/><text x="200" y="200" fill="#d9cfb6" font-size="22" font-family="sans-serif">LIVING</text><text x="450" y="200" fill="#d9cfb6" font-size="22" font-family="sans-serif">DINING</text><text x="160" y="390" fill="#d9cfb6" font-size="22" font-family="sans-serif">MASTER BED</text><text x="600" y="390" fill="#d9cfb6" font-size="22" font-family="sans-serif">KITCHEN</text>'
    : '<polygon points="400,90 700,240 400,390 100,240" fill="#1d1a14" stroke="#c9a24a" stroke-width="3"/><polygon points="100,240 400,390 400,470 100,320" fill="#141210" stroke="#c9a24a" stroke-width="3"/><polygon points="700,240 400,390 400,470 700,320" fill="#22201a" stroke="#c9a24a" stroke-width="3"/><rect x="330" y="200" width="140" height="60" fill="#c9a24a" opacity=".35"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560"><rect width="800" height="560" fill="#0d0d0e"/>${lines}<text x="40" y="530" fill="#c9a24a" font-size="20" font-family="sans-serif" letter-spacing="3">${title}</text><text x="760" y="530" text-anchor="end" fill="#777" font-size="14" font-family="sans-serif">${sub} — SAMPLE</text></svg>`;
}

async function seed() {
  const api = require('./api');
  // Sample Product List, Purchase List and Vendors (only into empty lists)
  for (const k of ['product', 'purchase', 'vendors']) { try { await api.lists.loadSample(k); } catch (_) { /* list already has items */ } }
  const C = [];
  for (const c of [
    { name: 'Rafiq Ahmed', company: 'Ahmed Holdings Ltd.', phone: '+880 1711-234567', email: 'rafiq@ahmedholdings.example', address: 'House 12, Road 45, Gulshan-2, Dhaka', notes: 'Prefers WhatsApp. Decision maker with his wife.' },
    { name: 'Nusrat Jahan', company: '', phone: '+880 1819-765432', email: 'nusrat.j@example.com', address: 'Flat B4, Road 7A, Dhanmondi, Dhaka', notes: '' },
    { name: 'Tanvir Hasan', company: 'Crescent Textiles', phone: '+880 1552-112233', email: 'tanvir@crescenttex.example', address: 'Plot 22, Sector 7, Uttara, Dhaka', notes: 'Corporate office fit-out. Pays by cheque.' },
    { name: 'Farzana Karim', company: 'Bistro Nine', phone: '+880 1670-998877', email: 'hello@bistronine.example', address: 'Road 11, Banani, Dhaka', notes: 'Restaurant interior.' },
    { name: 'Imran Chowdhury', company: '', phone: '+880 1912-445566', email: 'imran.c@example.com', address: 'Block C, Bashundhara R/A, Dhaka', notes: 'Duplex — wants Scandinavian style.' },
  ]) C.push(await api.clients.create(c));

  const P = [];
  for (const p of [
    { client: 0, name: 'Gulshan Penthouse Interior', address: 'House 12, Road 45, Gulshan-2', floor_area: 4200, budget: 6500000, start: -150, deadline: 45, stage: 'Construction & Execution' },
    { client: 1, name: 'Dhanmondi Apartment Renovation', address: 'Flat B4, Road 7A, Dhanmondi', floor_area: 1850, budget: 2200000, start: -80, deadline: 70, stage: '3D Visualization' },
    { client: 2, name: 'Crescent Textiles Head Office', address: 'Plot 22, Sector 7, Uttara', floor_area: 9500, budget: 12000000, start: -240, deadline: -5, stage: 'Construction & Execution' },
    { client: 3, name: 'Bistro Nine Restaurant', address: 'Road 11, Banani', floor_area: 2600, budget: 3800000, start: -300, deadline: -90, stage: 'Completed' },
    { client: 4, name: 'Bashundhara Duplex', address: 'Block C, Bashundhara R/A', floor_area: 3400, budget: 4800000, start: -20, deadline: 160, stage: 'Planning & Design' },
  ]) P.push(await api.projects.create({
    client_id: C[p.client].id, name: p.name, address: p.address, floor_area: p.floor_area, area_unit: 'sft',
    budget: p.budget, start_date: daysFromNow(p.start), deadline: daysFromNow(p.deadline), stage: p.stage,
    status: p.stage === 'Completed' ? 'Completed' : 'Active',
    notes: 'Sample project — safe to delete.',
  }));

  const BOQ = {
    0: [
      { section: 'Living Room', description: 'False ceiling with cove light', details: '12mm gypsum board on GI frame with cove profile, putty and 2 coats paint, complete as per design', unit: 'sft', nos: 1, length: 42, width: 30, rate: 165 },
      { section: 'Living Room', description: 'Wooden ceiling batten', details: 'Teak-finish battens on MDF backing with PU lacquer, complete as per design', unit: 'sft', nos: 1, length: 18, width: 14, rate: 520 },
      { section: 'Living Room', description: 'Feature wall paneling', details: 'Natural veneer on 18mm MDF with brass inlay strips, PU lacquer finish', unit: 'sft', nos: 2, length: 16, height: 10, rate: 950 },
      { section: 'Whole Apartment', description: 'Interior paint', details: 'Putty, primer and 2 coats premium plastic emulsion', unit: 'sft', quantity: 7800, rate: 38 },
      { section: 'Whole Apartment', description: 'Italian marble flooring', details: 'Supply, laying, grinding and polishing', unit: 'sft', quantity: 2400, rate: 680 },
      { section: 'Master Bedroom', description: 'Wardrobe', details: '18mm Gorjon ply carcass with lacquered MDF shutters, SS hinges and drawer channels, complete as per design', unit: 'rft', nos: 1, length: 14, rate: 14500 },
      { section: 'Living Room', description: 'TV cabinet', details: '18mm Gorjon ply with acrylic sheet palla, hidden storage, SS hinges and drawer channel, complete as per design', unit: 'nos', quantity: 1, rate: 145000 },
      { section: 'Kitchen', description: 'Kitchen cabinet — U shape', details: '18mm Gorjon ply with HPL sheet palla, PVC bottom board, quartz countertop, SS hardware', unit: 'rft', quantity: 24, rate: 22000 },
      { section: 'Whole Apartment', description: 'Lighting and electrical', details: '5W panel lights and warm-colour strip light in false ceiling, supply and fixing', unit: 'nos', quantity: 86, rate: 2200 },
    ],
    1: [
      { section: 'Living Room', description: 'Gypsum false ceiling', unit: 'sft', nos: 1, length: 22, width: 18, rate: 160 },
      { section: 'Living Room', description: 'Wall paneling with fluted MDF', unit: 'sft', nos: 1, length: 14, height: 9, rate: 780 },
      { section: 'Bedrooms', description: 'Wardrobes, laminate finish', unit: 'rft', quantity: 26, rate: 9800 },
      { section: 'Whole Apartment', description: 'Interior painting (Berger Easy Clean)', unit: 'sft', quantity: 5200, rate: 34 },
      { section: 'Whole Apartment', description: 'Curtain tracks and blinds', unit: 'rft', quantity: 64, rate: 1450 },
    ],
    2: [
      { section: 'Open Office', description: 'Linear workstations with partitions', unit: 'nos', quantity: 64, rate: 38000 },
      { section: 'Meeting Rooms', description: 'Glass partition with frosted film', unit: 'sft', nos: 3, length: 24, height: 9, rate: 1150 },
      { section: 'Whole Office', description: 'Acoustic mineral fibre ceiling tiles', unit: 'sft', quantity: 8200, rate: 210 },
      { section: 'Whole Office', description: 'Carpet tiles, commercial grade', unit: 'sft', quantity: 6400, rate: 260 },
      { section: 'Reception', description: 'Reception desk with corian top and logo wall', unit: 'lot', quantity: 1, rate: 650000 },
    ],
    3: [
      { section: 'Dining Hall', description: 'Fixed booth seating, upholstered', unit: 'rft', quantity: 58, rate: 12500 },
      { section: 'Dining Hall', description: 'Feature ceiling with timber slats', unit: 'sft', quantity: 1400, rate: 640 },
      { section: 'Bar', description: 'Bar counter with terrazzo top', unit: 'rft', quantity: 22, rate: 26000 },
      { section: 'Whole Restaurant', description: 'Pendant and track lighting', unit: 'lot', quantity: 1, rate: 420000 },
    ],
    4: [
      { section: 'Whole Duplex', description: 'Concept design, space planning and mood boards', unit: 'sft', quantity: 3400, rate: 60 },
      { section: 'Whole Duplex', description: '3D visualization — 12 views', unit: 'nos', quantity: 12, rate: 9000 },
    ],
  };
  for (const [i, items] of Object.entries(BOQ)) await api.projects.saveBoq(P[i].id, { items });

  // Quotations from BOQ; accept the ones that went ahead (sets contract value).
  const discounts = { 0: 150000, 1: 50000, 2: 500000, 3: 120000, 4: 0 };
  const quotes = {};
  for (const i of [0, 1, 2, 3, 4]) {
    const qd = new Date(P[i].start_date + 'T00:00:00'); qd.setDate(qd.getDate() - 10);
    const q = await api.docs.create({ type: 'quotation', project_id: P[i].id, source: 'boq', date: ymd(qd), discount: discounts[i], notes: 'Prices include materials, labour and site supervision.' });
    quotes[i] = q;
    await api.docs.update(q.id, { status: i === 4 ? 'Sent' : 'Accepted' });
  }
  // Bashundhara: design-fee contract only
  await api.projects.update(P[4].id, { ...(await api.projects.get(P[4].id)), contract_value: 300000 });

  // Amounts are given as a share of each project's contract value so the sample numbers stay consistent.
  const cv = [];
  for (const p of P) cv.push((await api.projects.get(p.id)).contract_value);
  const share = (i, pct) => Math.round((cv[i] * pct) / 1000) * 1000;
  const pay = (i, d, pct, type, method, ref) => api.payments.create({ project_id: P[i].id, date: daysFromNow(d), amount: share(i, pct), type, method, reference: ref });
  await pay(0, -148, 0.40, 'Advance', 'Bank transfer', 'BEFTN 88231');
  await pay(0, -95, 0.25, 'Installment', 'Cheque', 'CHQ 004512');
  await pay(0, -40, 0.15, 'Installment', 'Bank transfer', 'BEFTN 90410');
  await pay(1, -78, 0.40, 'Advance', 'bKash', 'TXN 8KD2L1');
  await pay(1, -20, 0.10, 'Installment', 'Cash', '');
  await pay(2, -235, 0.30, 'Advance', 'Cheque', 'CHQ 117781');
  await pay(2, -170, 0.20, 'Installment', 'Cheque', 'CHQ 117902');
  await pay(2, -100, 0.20, 'Installment', 'Cheque', 'CHQ 118120');
  await pay(2, -30, 0.15, 'Installment', 'Cheque', 'CHQ 118544');
  await pay(3, -295, 0.40, 'Advance', 'Bank transfer', 'NPSB 22019');
  await pay(3, -200, 0.35, 'Installment', 'Bank transfer', 'NPSB 23107');
  await pay(3, -120, 0.25, 'Final', 'Bank transfer', 'NPSB 24990');
  await pay(4, -18, 0.40, 'Advance', 'Cash', '');

  const exp = (i, d, description, paid_to, pct) => api.expenses.create({ project_id: P[i].id, date: daysFromNow(d), description, paid_to, amount: share(i, pct), pay_method: paid_to === 'Staff' ? 'Cash' : 'Bank transfer' });
  await exp(0, -140, 'Marble purchase — first lot', 'Rahim Marble House', 0.22);
  await exp(0, -110, 'Gypsum board & profiles', 'Gypsum Point', 0.05);
  await exp(0, -70, 'Carpentry labour (4 weeks)', 'Kader Woodworks', 0.09);
  await exp(0, -25, 'Veneer & brass inlay material', 'Hatirpool Timber', 0.07);
  await exp(1, -60, '3D rendering outsource', 'RenderLab BD', 0.06);
  await exp(1, -15, 'Site measurement & transport', 'Staff', 0.01);
  await exp(2, -220, 'Workstation fabrication advance', 'Metro Furniture', 0.17);
  await exp(2, -160, 'Glass partitions', 'Clear Glass Ltd.', 0.09);
  await exp(2, -110, 'Ceiling tiles & grid', 'Acoustic Solutions', 0.15);
  await exp(2, -60, 'Carpet tiles', 'Floor Craft', 0.13);
  await exp(2, -10, 'Electrical subcontractor', 'Power Line Engineering', 0.08);
  await exp(3, -280, 'Booth seating & upholstery', 'Comfort Seating', 0.25);
  await exp(3, -220, 'Timber slats & terrazzo', 'Hatirpool Timber', 0.28);
  await exp(3, -160, 'Lighting fixtures', 'Lumina Lights', 0.12);
  await exp(4, -12, 'Site survey', 'Staff', 0.02);

  // Itemised purchase bills picked from the Purchase List (price edited on one line)
  const item = (n) => api.lists.catalog.findByName('purchase', n);
  const bill = async (i, d, vendor, ref, lines) => api.expenses.createBatch({
    project_id: P[i].id, date: daysFromNow(d), vendor_name: vendor, reference: ref, pay_method: /Woodworks|Team/.test(vendor) ? 'Cash' : 'Bank transfer',
    lines: await Promise.all(lines.map(async ([n, qty, rate]) => { const it = await item(n); return { item_id: it.id, description: it.name, unit: it.unit, quantity: qty, rate: rate == null ? it.rate : rate }; })),
  });
  await bill(1, -30, 'Hatirpool Timber', 'HT-2291', [['MDF board 18mm', 14, 3000], ['Laminate sheet 1mm', 10], ['Wood glue 5kg', 2]]);
  await bill(1, -28, 'Kader Woodworks', 'Week 1', [['Carpenter (daily)', 12], ['Helper (daily)', 6]]);
  await bill(4, -8, 'Gypsum Point', 'GP-7781', [['Gypsum board 12mm', 40], ['GI channel and stud', 60, 175]]);

  // Invoices for the running projects
  const inv = await api.docs.create({ type: 'invoice', project_id: P[0].id, source: 'blank', date: daysFromNow(-5), items: [
    { description: 'Running bill — Construction & Execution stage (Installment 4)', unit: 'lot', quantity: 1, rate: share(0, 0.15) },
  ], notes: 'Please pay within 7 days of receiving this invoice.' });
  await api.docs.update(inv.id, { status: 'Sent' });
  await api.docs.create({ type: 'invoice', project_id: P[1].id, source: 'blank', date: daysFromNow(-1), items: [
    { description: '3D Visualization stage — completion bill', unit: 'lot', quantity: 1, rate: share(1, 0.25) },
  ] });

  // A couple of sample drawings so the Files tab isn't empty
  const storage = require('./storage');
  const addSvg = async (i, cat, file, svg) => {
    const stored = await storage.saveBuffer('files', file, Buffer.from(svg), 'image/svg+xml');
    await api.files.register(P[i].id, { stored, name: file, size: Buffer.byteLength(svg), category: cat, notes: 'Sample file', mime: 'image/svg+xml' });
  };
  await addSvg(0, 'Drawing', 'Gulshan-Penthouse-Floor-Plan.svg', sampleSvg('FLOOR PLAN — LEVEL 12', 'Gulshan Penthouse', 'plan'));
  await addSvg(0, '3D Image', 'Gulshan-Living-3D-View.svg', sampleSvg('3D VIEW — LIVING', 'Gulshan Penthouse', '3d'));
  await addSvg(1, 'Drawing', 'Dhanmondi-Layout.svg', sampleSvg('LAYOUT PLAN', 'Dhanmondi Apartment', 'plan'));

  await db.setSetting('sample_data', '1');
}

// Local installs start with sample data the very first time. The cloud starts empty.
async function seedIfEmpty() {
  const s = await db.getSettings();
  if (s.seeded === '1') return;
  const n = (await db.one('SELECT COUNT(*) AS n FROM clients')).n;
  if (n === 0 && !db.CLOUD) await seed();
  await db.setSetting('seeded', '1');
}

module.exports = { seed, seedIfEmpty };
