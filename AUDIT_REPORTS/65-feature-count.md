# 65 — NFS-POS feature count (2026-12-29)

Owner ask: "How many feature in this project".

## How counted (honest method)

- **Feature = one user-facing capability** a shop user can actually use
  (a screen action, workflow, or setting), not a code file, API route, or
  button micro-detail. Related micro-actions are grouped into one feature.
- Verified against the current tree: 23 frontend pages, 258 backend API
  routes, 55 Prisma models, component folders, and AUDIT_REPORTS 01–64.
- **Half-built / not-live-verified items are listed separately at the end
  and are NOT counted** in the total.
- Advanced/hidden upstream features (Spain Verifactu, India IFSC/PIN
  masters, Woo/Shopify, API keys, branches/hub, warranty/serial) exist in
  code behind the Advanced toggle; they are listed separately and are
  **not counted** in the shop total, because the shop does not use them.
- "Works" = code + automated tests in repo. Real shop hardware (printer,
  scanner, camera, phone pairing) remains NOT TESTED on Nischal's device
  even where the software feature is complete.

## POS / Checkout

1. Product grid/list view with photo, price, stock, size/color cards
2. Live search filtering inside the product grid (name/NFS/SKU/barcode/size/color/category)
3. USB barcode scanner add (exact code, variant-aware)
4. Device camera barcode/QR scanning
5. Wireless mobile-phone scanner (pairing QR, multi-phone, revoke)
6. Category chips + All/Recently/Frequently/Favorites quick tabs
7. Product sorting + in-stock-only filter
8. Size/color variant picker at sale
9. Cart line quantity, item discount, remove
10. Hold/resume multiple named carts
11. Cart draft auto-save + restore after refresh/power cut, with revalidation
12. Step-wise Enter flow (Products → Cart → Payment → Confirm, never direct to review)
13. Full keyboard operation (arrows, F2–F7 payments, Esc/Backspace back)
14. Customer search/attach/add-new at POS (with photo)
15. Offline face recognition to identify customer (consent, cashier confirms)
16. Exchange/return inside checkout
17. Bill-level discount with cap
18. Nepal payments: Cash / Card / eSewa / FonePay / QR (static QR, manual confirm)
19. Split payment across methods
20. Udharo payment method (F7, full or partial, due date, credit limit warning)
21. "Customer gave" amount with change calculation; empty + Enter = full paid
22. Bill note section in checkout sidebar (printed on bill)
23. Signature pad on bill
24. Customer display (second screen showing cart/total)
25. Scan beep + payment sound
26. Three-column layout: sticky nav, product center, resizable/collapsible cart+checkout right sidebar
27. Easy Mode / सजिलो मोड (big text/targets, plain language, reduced nav)
28. Duplicate-sale prevention (idempotent checkout on refresh/lost response)
29. Serial/IMEI capture at sale when enabled
30. Loyalty points earn/redeem
31. Store credit (dena baki) applied to a new bill
32. Favorite products marking

## Inventory / Products

1. Product add/edit/delete with purchase price, MRP/selling price, stock
2. Size/color variants with own stock and price
3. Permanent sequential NFS-001 product codes
4. Product photo: take with camera or select file
5. Bulk add spreadsheet grid (no barcode needed, Enter cell-to-cell)
6. Size × Color matrix variant row generator
7. Paste rows from Excel/Google Sheets into bulk grid
8. CSV import with header mapping, validation, duplicate warnings
9. Bulk edit of existing products
10. Low-stock filter + per-product/variant low-stock threshold
11. Inventory search/filter/sort (NFS, SKU, size, color)
12. Stock adjustment (add/remove with reason)
13. Stock movement history per product
14. Physical stock counting sessions
15. Damaged stock marking
16. Reorder suggestions
17. Auto-save drafts for product form and bulk grid, restore prompt
18. Supplier name recent-choices + autofill on product entry
19. Inventory CSV export
20. Quantity arrows stepping 1 (typed decimals still allowed)

## Codes / QR / Labels

1. Codes Center overview with code status totals
2. QR code generation for products (NFS code payload)
3. Barcode generation (multiple symbologies)
4. Unique QR per physical piece (NFS-001-0007), auto-removed when sold
5. Backfill unit QRs for existing stock (preview then generate)
6. Auto-generate unit QRs on new stock (bulk, CSV, purchase, stock-up)
7. Label size presets Small/Medium/Large/XL + QR size slider with quiet zone
8. Print Center: batch label printing with preview matching print
9. Print queue with job history
10. Label templates
11. Printer management + calibration
12. Code lifecycle history (created/printed/sold/returned/damaged)
13. Stock-vs-unit-QR mismatch reconciliation list
14. Sold/duplicate unit scan blocking with plain message

## Customers / Udharo / Dena Baki

1. Customer add/edit with phone, address, PAN
2. Customer photo (take/select) with initials fallback avatar
3. Customer purchase/return/payment history
4. Udharo book — Lina Baki (to collect) with totals and aging
5. Dena Baki (to give) section with totals and net position
6. Record udharo payment (partial/full) with running-balance ledger
7. Credit limit per customer + overdue due dates
8. Credit/udharo report
9. Pay dena baki in cash (day-end cash-out) or use in next purchase
10. WhatsApp/Viber reminder links (prefilled, user sends)
11. Customer loyalty page link + WhatsApp share
12. Face enrollment with consent; delete photo deletes face data
13. Top-loyalty customers widget

## Suppliers / Purchasing / Expenses

1. Supplier add/edit with photo
2. Purchase orders create/edit
3. Receive stock against purchase order (auto unit QRs)
4. Supplier payable book (due list, FIFO payment allocation, advances)
5. Supplier payment history
6. Expenses entry (rent, tea, transport, electricity, salary, packaging, other)
7. Drawer-cash expense toggle feeding day-end

## Sales / Orders / Returns

1. Sales invoice list with advanced filters
2. Invoice detail view with note editing (admin/manager)
3. Returns with refund to cash, dena baki, or adjust in new bill
4. Exchange validity days setting with admin override
5. Invoice cancel releasing stock and unit QRs
6. Orders intake list with status pipeline
7. Collect payment on orders
8. Receipt reprint marked COPY OF ORIGINAL
9. Share bill actions (WhatsApp etc.)

## Dashboard / Reports / Day-end

1. Dashboard sales summary, charts, low-stock, quick links
2. Day-end cash closing (opening, counted vs expected, difference in plain Nepali)
3. Day-end payment-method breakdown + print/WhatsApp summary + history
4. Sales reports with charts and date ranges
5. Profit report including expenses (honest net)
6. By-cashier and by-product margin reports
7. Payment reconciliation report
8. Inventory valuation report
9. Dead-stock report (60/90 days, locked value, suggested discount, CSV/print)
10. Report exports (CSV, formula-injection safe)
11. Global search (Ctrl+K) across products/customers/pages

## Nepal Billing / Printing

1. PAN/VAT settings (9-digit PAN validation, VAT toggle)
2. Sequential fiscal-year bill numbers (NFS-2083/84-0001, never reused)
3. VAT Tax Invoice / PAN Invoice / legacy bill modes
4. BS + AD date on bill, buyer name/address/PAN
5. Amount in words in English and Nepali
6. VAT sale Rs 10,000+ buyer-detail enforcement
7. Thermal 80mm receipt printing
8. A4/A5 invoice PDF
9. ESC/POS direct printer output
10. Centered "Thank you! Visit again" footer + note printing
11. Print-bridge for host printers (standalone)

## Settings / Users / Security

1. Shop settings (name, address, logo, currency NPR, locale)
2. Staff users with admin/manager/cashier roles and permissions
3. Cashier permission gates (no profit/export/customer PAN access)
4. First-admin setup token on fresh install
5. Password confirmation for sensitive actions
6. Audit log with admin viewer (drawer, payouts, exports, scanner, credit)
7. Backend connection settings (Local/Supabase/Firebase/Custom + real test, encrypted masked keys)
8. Nepal payment QR settings (eSewa/FonePay/QR images)
9. Advanced toggle hiding bloat (default off, reversible)
10. Backup download + restore with validation and zip-bomb caps
11. Session security (secure cookie on HTTPS, logout revokes token, rate-limited login)
12. Language English/Nepali (independent of Easy Mode) + dark/light theme
13. Feature toggles (serial tracking, loyalty, etc.)

## Mobile / Offline / Platform

1. Fully offline local operation (SQLite on shop device, visible data/ folder)
2. Backup = copy data/ folder; restore = replace it
3. PWA installable shell with offline fallback
4. One-command launchers (start.sh / NFS-POS.bat) installing Docker, health wait, open browser
5. Low-end mode compose for 2GB-class machines
6. LAN access for other devices + Caddy HTTPS profile for phone camera
7. Sticky navbar and sidebar app-wide; mobile drawer/bottom nav
8. Online/offline status indicator (honest, no fake cloud sync claim)
9. Docker volume → data/ folder migration in launcher

## Not counted — half-built / unverified / irrelevant

- Shifts: API exists, no dedicated UI (day-end covers daily closing).
- Orders collect payment: Cash/Card only, no eSewa/FonePay/QR there yet.
- WooCommerce/Shopify integrations: code present, never live-verified.
- External API + API keys/MCP access: present behind Advanced, unused.
- Verifactu/AEAT (Spain tax), IFSC/PIN/tax masters (India): upstream
  heritage, hidden behind Advanced, irrelevant in Nepal.
- Branches/hub/franchise sync: hidden, irrelevant for single shop.
- Warranty section: hidden unless serial tracking on.
- Email reports + announcements: present behind Advanced, unverified live.
- In-app updater: image mismatch known; do not rely on it.
- Print-bridge Docker wiring: bridge works standalone, compose wiring open.
- CasaOS/deb/tray packaging: stale, unsupported for this shop.
- Dynamic eSewa/FonePay merchant API confirmation: future, needs merchant
  credentials; current QR is static + manual confirm.
- Cloud sync (Supabase/Firebase): connection test only, data stays local.
- IRD/CBMS: bill format follows prescribed fields; software is not
  IRD-listed and CBMS is not connected.
- Spanish locale: files kept for parity, hidden from picker.

## Total

| Area | Features |
|---|---:|
| POS / Checkout | 32 |
| Inventory / Products | 20 |
| Codes / QR / Labels | 14 |
| Customers / Udharo / Dena Baki | 13 |
| Suppliers / Purchasing / Expenses | 7 |
| Sales / Orders / Returns | 9 |
| Dashboard / Reports / Day-end | 11 |
| Nepal Billing / Printing | 11 |
| Settings / Users / Security | 13 |
| Mobile / Offline / Platform | 9 |
| **Total counted shop features** | **139** |

Plus 15 half-built/hidden/irrelevant items listed above, not counted.
Counting micro-actions separately (every button/setting) would inflate
this well past 250; 139 is the honest user-facing capability count.
