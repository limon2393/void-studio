# VOID Studio Manager — Version 2.3

Two ways to run it:
- **On one computer (Mac or Windows):** follow the steps below. Nothing to sign up for.
- **Online, from anywhere:** see **DEPLOY-TO-VERCEL.md**. It uses Vercel, Turso and Vercel Blob, and adds a password login. A backup from the computer version moves all data, including drawings, to the cloud version in one step.

Management software for **VOID INTERIOR STUDIO**. It runs on your own computer (Mac or Windows) and opens in your web browser. No internet, hosting or subscription is needed. All records stay on your computer.

---

## 1. One-time setup

### Step 1: Install Node.js (free)
VOID Studio needs Node.js, a free program that runs the software in the background.

1. Go to **https://nodejs.org**
2. Download the **LTS** version (version 22.13 or newer, for example 24.x LTS).
3. Open the downloaded file and click *Continue / Next* until it finishes. Keep all the default options.

### Step 2: Put the VOID Studio folder somewhere safe
Unzip `VOID-Studio-Manager.zip` and move the **VOID Studio Manager** folder into your **Documents** folder.

> Keep this folder. Your database, uploaded drawings and backups are stored inside it, in the `data` subfolder.

---

## 2. Starting the software

### On a Mac
1. Open the **VOID Studio Manager** folder.
2. Double-click **`Start VOID Studio (Mac).command`**.
3. **The first time only**, macOS may say the file "cannot be opened because it is from an unidentified developer". If that happens:
   - **right-click** (or Control-click) the file and choose **Open**, then click **Open** again.
   - On newer macOS versions, go to **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**.
4. A black Terminal window opens and your browser opens **http://localhost:4870**.

### On Windows
1. Open the **VOID Studio Manager** folder.
2. Double-click **`Start VOID Studio (Windows).bat`**.
3. **The first time only**, Windows may show "Windows protected your PC". If it does, click **More info → Run anyway**.
4. A black window opens and your browser opens **http://localhost:4870**.

### Important
- **Keep the black window open** while you work. It is the engine of the software.
- To **stop** the software, close the black window. Your work is saved automatically as you go, so there is no "Save file" step.
- **Bookmark** `http://localhost:4870` in your browser. Chrome, Edge and Safari all work.
- **Desktop shortcut:**
  - Mac: right-click the start file → *Make Alias* → drag the alias to your Desktop or Dock.
  - Windows: right-click the start file → *Send to → Desktop (create shortcut)*.

---

## 3. Using the software

The first time you open it, the software contains **sample data** (5 clients and 5 projects with BOQs, payments, quotations and invoices), so you can try everything safely.

**When you are ready for real work:** go to **Settings & Backup → Clear all data…** and type `ERASE`. A backup is made first, so this can be undone.

| Section | What you do there |
|---|---|
| **Dashboard** | Shows total project revenue, money collected, receivables, expenses and profit. Also shows a 12-month cash-flow chart, projects by stage, upcoming deadlines, the largest dues and recent payments. |
| **Clients** | Add, edit, search and delete clients. Click a client to see all of their projects and how much they have paid. |
| **Projects** | Add a project with its name, client, address, floor area, budget and deadline. Search and filter by stage or status. |
| **Project page** | Click a stage bar to move the project through **Planning & Design → 3D Visualization → Construction & Execution → Completed**. The project page has six tabs: Overview, BOQ, Payments, Expenses, Quotations & Invoices, and Drawings & Files. |
| **BOQ** | One row per item. Enter measurements in feet: **Quantity = Nos × L × W × H**, using only the measurements you fill in. For example, a ceiling uses L × W, a wall uses L × H, and running feet use L only. For items like "TV unit — 1 nos", leave the measurements blank and type the quantity. Press **Enter** on the last row to add a new row. Section subtotals and the total update instantly. Remember to click **Save BOQ**. |
| **Quotations & Invoices** | **Create quotation from BOQ** copies the BOQ into a quotation. Adjust it, add a **discount on the total**, and set the status. When you mark a quotation **Accepted**, the project's contract value is set to that quotation's total. **Make invoice from this** creates an invoice from a quotation. For installment bills, use **New invoice → Start blank** and add a single line. |
| **PDF** | Click **PDF / Print**. A professional A4 page opens with your logo, the amount in words (lakh/crore) and a project account summary. Click **Save PDF / Print** and choose **Save as PDF** (Mac) or **Microsoft Print to PDF** (Windows). Turn off "Headers and footers". |
| **Payments** | Record each advance, installment or final payment with its date, method (cash, bank, cheque, bKash…) and reference. **Due = contract value − total paid.** |
| **Expenses** | Record what you spend on each project. **Profit = money collected − expenses.** Projected profit = contract value − expenses. |
| **Drawings & Files** | Drag in drawings, 3D renders, site photos, PDFs, DWG, SKP and other files, sorted by category. Files are copied into VOID Studio's own folder. |
| **Settings & Backup** | Company details, logo, numbering prefix, quotation validity, terms & conditions and bank details (these appear on every PDF). Also export, import and backups. |

### Lists: Product List, Purchase List and Vendors (new in 1.1)

| List | What it is for |
|---|---|
| **Product List** | Your standard items and rates for BOQs and quotations. Each item has a name, a description/specification, a category, a unit and a rate. |
| **Purchase List** | Materials, labour and other things you buy. Each item has a name, a UOM and a unit price. |
| **Vendors** | Suppliers, labour teams, contractors, transport and services. Each vendor has a type, a contact person and a phone number. |

**Making a BOQ or quotation**

Each line has the columns **Item Name | Description | Unit | Qty | Rate | Amount | Room / Area**. The PDF uses the same order, and each room is shaded in its own colour.

1. In the **Item Name** cell, type a few letters, for example `wardr` or `gyp cove`.
2. Choose an item with the mouse, or with **↑ ↓** and **Enter**. The item name, description, unit and rate fill in.
3. Type the **Room / Area** for the line, for example Living Room, Dining Room or Kitchen. Suggestions appear, but any text is allowed. A new line starts with the same room as the line above it.
4. Enter the measurements or quantity.
5. The **rate stays editable**, so you can give each client a different price. Your Product List is not changed.
6. To add many items at once, use **Add from Product List**, tick the items, and click **Add selected**.
7. To keep an item you typed by hand, click the ☆ on its row to save it to the Product List.

**Adding an expense**
1. Click **Add expense**. One expense can hold a whole supplier bill with several items.
2. **Vendor:** click the box to see all vendors grouped by type, or type a few letters of the name. You can also type a type, for example `labour`, to see only labour teams.
3. **Item:** type a few letters of the item. The UOM and unit price fill in from the Purchase List. Then type the **Qty**, and the amount is calculated.
4. **Different price this time?** Type the new price in the same cell. Tick **update list price** if it should become the new standard price.
5. **Fixed costs** such as labour contracts or transport can be entered without a Qty. Just type the **amount**.
6. Items and vendors that are not in your lists are added automatically, unless you untick **Add new items and vendors to my lists**.
7. On the **Expenses** page, filter by project, vendor, vendor type, date or text. Clicking a vendor on the **Vendors** page shows everything bought from them.

**Bulk upload (Excel or CSV)**

Each list page has **Upload Excel / CSV** and **Download template**. You can use your own Excel file. The headings only need to be similar:

| List | Headings it understands |
|---|---|
| Product List and Purchase List | **Item Name** (required), Code, Description, Category, Unit or UOM, Rate or Price or Unit Price |
| Vendors | **Name** (required), Type, Contact Person, Phone, Address, Notes |

- A row whose code or name matches an existing item is **updated**. To change prices, upload your new price list.
- New names are added. Nothing is deleted.
- If any row has a problem (for example, a price that is not a number), nothing is uploaded, and you are told which row to fix.
- **Export** downloads the list in the same layout, so you can edit it in Excel and upload it again.

### Your logo
Go to **Settings & Backup → Upload logo**. A PNG or SVG with a transparent background looks best. The logo then appears in the sidebar and on every quotation and invoice.

### Numbering
Numbers are created automatically, for example:
- Projects: `VIS-P-2026-001`
- Quotations: `VIS-Q-2026-001`
- Invoices: `VIS-INV-2026-001`

You can change the prefix `VIS` in Settings.

---

## 4. Backups and restore

- **Automatic:** a full backup (database + all uploaded files, in a single `.zip`) is made each day you start the software and every 6 hours while it runs. The latest 30 automatic backups are kept in `data/backups`.
- **Manual:** go to **Settings & Backup → Back up now**, then download the backup.
- **Recommended:** once a week, download a backup and copy it to a USB drive or Google Drive. If the computer is lost or damaged, that copy is your safety net.
- **Restore:** go to **Settings & Backup** and click **Restore** next to a backup, or use **Restore from a backup file…**. Your current data is backed up first, so a restore can always be undone.

### Moving between Mac and Windows
1. On the first computer: **Back up now**, then click the download button.
2. Copy the `.zip` to the other computer (USB, email or Google Drive).
3. On the other computer: **Settings & Backup → Restore from a backup file…**

The same backup works on both systems.

> Do **not** use the software on two computers at the same time and expect both to stay in sync. Work on one computer, then move the backup to the other.

---

## 5. Export and import (Excel / CSV)

- **Everything as Excel (.xlsx):** a single workbook with sheets for Clients, Projects, Payments, Expenses, BOQ and Documents.
- **CSV per list:** opens in Excel, Numbers or Google Sheets.
- **Import from CSV:** supports clients, projects, payments and expenses.
  - The easiest template is an export of the same list.
  - Rows with an existing `id` are **updated**. Only the columns present in the file are changed.
  - Rows without an `id` are **added**.
  - If any row has a problem, **nothing** is imported, and you are told which row and why.
  - In Excel, save the file as **CSV UTF-8**.

---

## 6. Troubleshooting

| Problem | Fix |
|---|---|
| The browser says "This site can't be reached" | The black window was closed. Double-click the start file again. |
| "Node.js is not installed" | Install the LTS version from nodejs.org (step 1 of setup). |
| "needs Node.js 22.13 or newer" | Install the current LTS from nodejs.org. It replaces the old version. |
| The page looks old after an update | Press **Cmd+Shift+R** (Mac) or **Ctrl+F5** (Windows). |
| Starting it twice | That is fine. The second start simply opens the browser to the copy that is already running. |
| Where is my data? | In the `data` folder inside the VOID Studio Manager folder. The full path is shown at the bottom of Settings. |

---

## 7. Development plan

**Version 1 (this release)**
- ✅ Client database: add, edit, search, delete (blocked while the client still has projects)
- ✅ Project database: name, client, address, floor area (sft/sqm), budget, contract value, start date, deadline, stage, status
- ✅ Project stages: Planning & Design → 3D Visualization → Construction & Execution → Completed
- ✅ Business dashboard: revenue, collected, receivables, expenses, profit, 12-month cash flow, stages, deadlines
- ✅ BOQ with measurements (Nos × L × W × H), sections, unit rates and automatic totals
- ✅ Quotations and invoices with discount on total, BDT amounts in words, A4 PDF via print
- ✅ Payment tracking: advance, installment, final; paid and due per project
- ✅ Expense tracking per project (no categories, as requested)
- ✅ Drawings, 3D images, site photos and documents per project
- ✅ Excel/CSV export, CSV import
- ✅ SQLite database, automatic backups, restore, cross-platform backup file
- ✅ Sample data for testing; "Clear all data" to start fresh

**Version 1.1**
- ✅ Product List with type-to-search in the BOQ and quotation editors; rate editable per client; item details printed under each line
- ✅ Purchase List with type-to-search in expenses; UOM and price filled automatically; Qty × price; edit the price and optionally update the list price; "last paid" price shown
- ✅ Vendors and suppliers (Supplier, Labour, Contractor, Transport, Service, Other) as a dropdown in expenses and as a filter on the Expenses page
- ✅ Multi-item supplier bills with a bill/memo number
- ✅ Bulk upload of all three lists from Excel (.xlsx) or CSV, with templates and export
- ✅ Existing version 1 databases and backups are upgraded automatically, with no data lost

**Version 2.3**
- ✅ **Project at a glance** chart on each project's Overview:
  - A donut splits the contract into spent, profit so far and still to collect. Any overspending shows as a striped slice.
  - Bars show where the money was spent, by vendor type or by vendor.
  - Hover over a slice for the exact amount.
- ✅ **Signature & seal** (Settings → Signature & seal):
  - Upload a photo or scan; the white background is removed automatically.
  - It prints above "For VOID INTERIOR" on quotations, invoices, money receipts and payment vouchers.
  - It can be switched off without removing it.

**Version 2.2**
- ✅ On Vercel, a missing setting now shows a plain message saying exactly what to add, instead of a crash ("Request failed")
- ✅ Recognises database settings named by the Turso integration with a prefix (e.g. `STORAGE_TURSO_DATABASE_URL`)

**Version 2.1**
- ✅ **Money receipt** for every payment received from a client. Click **Receipt** on the payment, or tick "Open the money receipt after saving". Receipts are numbered `VIS-MR-2026-0012` and show the amount in words, the payment method or cheque number, and the client's balance.
- ✅ **Payment voucher (paid copy)** for every expense paid to a vendor or contractor. Click **Paid copy** on the expense, or tick "Open the paid copy after saving". Vouchers are numbered `VIS-PV-2026-0040`. A bill with several items prints as one voucher, or switch to "This item only".
- ✅ Expenses now record **Paid by** (Cash, Bank transfer, Cheque, bKash…)

**Version 2.0**
- ✅ Cloud version for Vercel: Turso cloud database, private Vercel Blob storage for drawings, password login, nightly cloud backups
- ✅ Backups move between computer and cloud in either direction (Settings → Restore from a backup file)
- ✅ Settings → Run system check, which confirms the database, storage, uploads and backups are working

**Version 1.2**
- ✅ Quotation, invoice and BOQ lines use separate **Item Name** and **Description** columns
- ✅ **Room / Area** column (typed by hand, with suggestions) replaces Section
- ✅ PDF layout follows VOID's existing BOQ format, with a coloured Room / Area cell per room

**Business rules used in version 1** (confirmed with the client)
- Currency BDT, Indian/Bangladeshi digit grouping (12,34,567)
- No VAT, AIT or TDS — quantity × rate only
- Discount applies to the quotation or invoice total, not per line
- Payments are not tied to project stages; no fixed advance percentage
- Expenses are tracked per project without categories
- Terms & conditions and bank details are to be filled in later in Settings

**Possible next steps** (ask when needed)
- VAT/AIT lines on documents if they become necessary
- Payment reminders and an overdue-invoice list
- Password lock on start-up
- Packaged desktop app (.dmg / .exe) instead of the start files

---

## Technical notes (for whoever maintains this)

- **Runtime:** Node.js ≥ 22.13. It uses the built-in `node:sqlite`, so there are **no npm dependencies** and no native builds — the same folder runs on macOS (Intel and Apple Silicon) and Windows.
- **Server:** `server.js` is a plain `http` server bound to `127.0.0.1:4870` only, so it cannot be reached from the network. Cross-site writes and foreign `Host` headers are rejected.
- **Code layout:**
  - `lib/db.js` — schema and settings
  - `lib/api.js` — business logic
  - `lib/lists.js` — Product List, Purchase List, Vendors, bulk upload
  - `lib/backup.js` — backup and restore
  - `lib/files.js` — ZIP, XLSX and CSV handling
  - `lib/seed.js` — sample data
  - `public/` — the browser interface (vanilla JavaScript). `lists.js` holds the list pages, the type-to-search dropdown and the expense form.
  - `print.html` — the PDF layout
- **Data:**
  - `data/void-studio.db` (SQLite, WAL mode)
  - `data/uploads/`
  - `data/backups/`
  - Set the `VOID_DATA_DIR` environment variable to store data elsewhere.
- **Port:** set `PORT=5000` to use a different port.
- **Fonts:** Cormorant Garamond and Inter are bundled (SIL Open Font License) so the interface works offline.
