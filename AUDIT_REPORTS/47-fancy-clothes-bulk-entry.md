# 47 — Fancy/clothes suitability, Fast Bulk Entry, Auto-Save, Easy Mode (2026-12-29)

Owner ask: analyze the project for Nischal Fancy Store (clothes/fancy goods);
add-product was 1 at a time but he must enter hundreds of items in hand with
no QR/barcode; make Inventory manage everything easily. Follow-up: auto-save
is needed; what else can be added; the system must be usable by someone who
has not studied (low-literacy operator).

## Part A — Suitability analysis

### Already strong for a fancy/clothes shop
- Size/color/custom variants with per-variant stock and price; POS variant
  picker; variant label snapshotted on invoice lines.
- Permanent sequential NFS-001 codes, Codes Center labels (QR/barcode,
  print queue, calibration) — items with no manufacturer barcode get a
  shop label.
- Exchange/return in checkout (size exchange is daily life in clothing),
  Nepal payments (Cash/Card/eSewa/FonePay/QR/Split, offline static QR),
  step-wise Enter, keyboard-first operation, offline-first local billing.
- Product photo take-or-select, supplier name with MRU/autofill, purchasing,
  low-stock alerts, reports, customer dues.

### Gaps found
1. **Entry was 1 product at a time** (modal) or CSV/XLSX file import — no
   fast grid for hundreds of items in hand. ← fixed below
2. **CSV import allocated no NFS codes** (imported products had none). ← fixed
3. Inventory list: no bulk select/edit, no low-stock filter, search missed
   NFS code / size / color, no variant visibility, fixed sort. ← fixed
4. **No auto-save**: a refresh/power cut lost typed bulk rows and product
   form entries (POS cart already persisted 24h — verified). ← fixed
5. **Not usable by a low-literacy operator**: small text/buttons, typing
   everywhere, English-first. ← Easy Mode below

### Verdict
Suitable core for a fancy/clothes shop; with bulk entry + auto-save + Easy
Mode it now fits the real workflow (new stock arrives in bundles, no
barcodes, operator may not read much English).

## Part B — Fast Bulk Product Entry (Inventory → "Bulk add")
- Spreadsheet-like grid: Product name, Category, Supplier name, Size, Color,
  Purchase price, Selling price/MRP, Stock qty. No barcode needed — internal
  EAN-13 generated, **NFS codes auto-assigned sequentially on save**.
- Keyboard-first: Enter cell→cell, Enter at row end = new row with
  category/supplier/prices carried, ↑/↓ navigate, Ctrl+D duplicate row,
  Ctrl+Enter save all, Esc close-confirm. Category suggestions recent-first.
- **Size × Color matrix**: one item + sizes (S,M,L) × colors (Red,Blue) =
  6 variant rows in one tap; qty/price editable per row. On save, size/color
  rows of one item merge into ONE product with variants.
- **Paste** from Excel/Google Sheets (tabs or CSV, header aliases
  name/category/supplier/size/color/purchase_price/mrp/qty mapped and shown;
  no header = positional with a warning note). **CSV file** imports into the
  grid for review before saving.
- Inline per-row validation (name + MRP required), duplicate size/color =
  error, duplicate/existing name = warning. Error rows highlighted, stay in
  grid after save for fixing; valid rows commit in **one transaction batch**
  (`POST /api/products/bulk`, inventory permission, max 1000 rows,
  `batchKey` idempotent retry via new `BulkBatch` table, additive migration
  `20261231000000_bulk_entry`). Result summary: created count, NFS range,
  per-row errors/warnings, **Print labels in Codes** shortcut.
- Supplier name find-or-create (case-insensitive), so "KTM Garments" typed
  100 times is one supplier.

### How to enter 100 products fast
1. Inventory → **Bulk add**. 2. For clothes: fill the matrix (name, sizes,
colors, prices, qty each) → Add variant rows; repeat per design. For mixed
items: type row by row with Enter (defaults carry), or paste a Sheets list.
3. Ctrl+Enter → summary shows NFS range → Print labels in Codes → stick
labels on items. Done; POS search/scan finds them by name, size, color, NFS.

## Inventory management improvements
- Bulk select (checkboxes + select-all) and **bulk edit** category / selling
  price / purchase price / stock for selected (`PATCH /api/products/bulk-edit`;
  stock on variant products is skipped and reported, never desynced).
- Low-stock-only filter, sort (newest/name/stock/price), search now matches
  NFS code, SKU, variant size and color; Size/Color chips column; NFS code
  shown in list (admin).

## Auto-Save (never lose typed data)
- **Bulk grid**: every keystroke auto-saved (400ms debounce, localStorage,
  7-day expiry); reopening after refresh/power cut shows "Unfinished entry
  found" → Continue/Discard. "Saving… / Saved ✓" indicator. Cleared after a
  fully successful save; error rows remain drafted.
- **Product add form**: same draft auto-save + restore prompt; cleared on
  successful create.
- **POS cart**: already persisted (24h draft) — verified in code/tests.

## Easy Mode / सजिलो मोड (low-literacy operator)
- Header toggle **सजिलो मोड**, persisted per user; turning it on switches
  language to Nepali. Global: 18px base text, ≥48px touch targets, bigger
  inputs/table rows. Advanced keyboard flow untouched when off.
- Bulk Add in Easy Mode: tap chips instead of typing — category chips,
  size chips (XS–XXL, Free, 28–36), color chips **with color dots**,
  big −/+ quantity buttons; numeric keypad on price/qty fields.
- Inventory in Easy Mode: **photo-first cards** (big photo, name, big price,
  stock, size/color chips with dots), big green edit / red delete 🗑️,
  plain-Nepali delete confirm. Color-coded actions throughout (green save,
  red delete).

## Roadmap — what else to add (not built, prioritized)
1. **Udharo (credit) book** per customer with photo + WhatsApp/Viber reminder
   — fancy shops run on trust credit. (Customer dues exist; make it a book.)
2. **Seasonal collection / festival bundles** (Dashain/Tihar sets, combo
   price) + dead-stock report (not sold in 90 days → discount list).
3. **Voice entry in Nepali** ("kurti medium rato, nau saya" → row) and
   **photo search** (snap item → find product) for low-literacy operators.
4. Alteration/tailoring note + customer measurement card (blouse/suit).
5. Size-chart / fit note per category; try-room hold (reserve item 30 min).
6. Supplier-wise margin + reorder suggestion by size/color sell-through.
7. Layaway (advance booking, pay in parts, collect later).
8. Photo-per-row in bulk grid (camera burst while entering a bundle).

## Tests
- Backend new `test/bulk-entry.test.js` **5/5**: 121 products in one batch
  (6-variant tee + 120 plain + 1 broken row reported), NFS strictly
  sequential, barcodes generated, idempotent replay, duplicate-name warning,
  bulk edit + variant-stock skip, search by NFS/size/color, low-stock, sort,
  anonymous 401. Full backend **158/159** — only pre-existing VM fake-IP
  `desktop.process` failure.
- Frontend **185/185** (+6 bulk-entry, +4 autosave/easy; 1 product-entry
  expectation updated for server-side sort), `tsc --noEmit` clean,
  production build passes, i18n parity **1936/1936/1936** en/es/ne (+74 keys).
- NOT TESTED: real-browser visual (grid, Easy Mode cards, chips) and
  power-cut restore on the shop device — owner device after update.
