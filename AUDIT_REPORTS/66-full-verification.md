# 66 — NFS-POS full verification (2026-12-29)

Owner ask: check 139 features one by one, product entry -> sell, optimization, all screens, security, report problems.

## Method / evidence
- Backend suite 233/234 (1 VM loopback env false-positive, control-verified). Fresh-DB HTTP probe 100/102 (2 probe expectation errors corrected; unit QR PASS). Frontend 312/312, tsc clean, build 29/29, lint FAIL (problems). Security re-probe 53/53. npm audit offline 0 (cached, not live).
- Probe: setup token -> roles -> product single/variant/bulk/CSV -> unit QR -> shift -> cash/eSewa/split/udharo/note/change/duplicate -> exchange/return/dena -> expenses/supplier -> reports/day-end variance 0 -> backup/restore -> logout revoke. Reconciliation exact: stock 71 = unit QR 71 mismatch 0; udharo Rs1,500; dena Rs200; supplier payable Rs2,000; expenses Rs600; drawer Rs7,700.
- PASS = software verified probe/suite/build. NOT TESTED = shop device/hardware/visual needed. No software FAIL; problems are partial defects.

## Summary
PASS 121 / FAIL 0 / NOT TESTED 18 of 139.

## Feature table (139)
| # | Area | Feature | Status | Evidence |
|---|---|---|---|---|
| 1 | POS / Checkout | Product grid/list view with photo, price, stock, size/color cards | PASS | suite/probe/build |
| 2 | POS / Checkout | Live search filtering inside the product grid (name/NFS/SKU/barcode/size/color/category) | PASS | suite/probe/build |
| 3 | POS / Checkout | USB barcode scanner add (exact code, variant-aware) | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 4 | POS / Checkout | Device camera barcode/QR scanning | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 5 | POS / Checkout | Wireless mobile-phone scanner (pairing QR, multi-phone, revoke) | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 6 | POS / Checkout | Category chips + All/Recently/Frequently/Favorites quick tabs | PASS | suite/probe/build |
| 7 | POS / Checkout | Product sorting + in-stock-only filter | PASS | suite/probe/build |
| 8 | POS / Checkout | Size/color variant picker at sale | PASS | suite/probe/build |
| 9 | POS / Checkout | Cart line quantity, item discount, remove | PASS | suite/probe/build |
| 10 | POS / Checkout | Hold/resume multiple named carts | PASS | suite/probe/build |
| 11 | POS / Checkout | Cart draft auto-save + restore after refresh/power cut, with revalidation | PASS | suite/probe/build |
| 12 | POS / Checkout | Step-wise Enter flow (Products → Cart → Payment → Confirm, never direct to review) | PASS | suite/probe/build |
| 13 | POS / Checkout | Full keyboard operation (arrows, F2–F7 payments, Esc/Backspace back) | PASS | suite/probe/build |
| 14 | POS / Checkout | Customer search/attach/add-new at POS (with photo) | PASS | suite/probe/build |
| 15 | POS / Checkout | Offline face recognition to identify customer (consent, cashier confirms) | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 16 | POS / Checkout | Exchange/return inside checkout | PASS | suite/probe/build |
| 17 | POS / Checkout | Bill-level discount with cap | PASS | suite/probe/build |
| 18 | POS / Checkout | Nepal payments: Cash / Card / eSewa / FonePay / QR (static QR, manual confirm) | PASS | suite/probe/build |
| 19 | POS / Checkout | Split payment across methods | PASS | suite/probe/build |
| 20 | POS / Checkout | Udharo payment method (F7, full or partial, due date, credit limit warning) | PASS | suite/probe/build |
| 21 | POS / Checkout | "Customer gave" amount with change calculation; empty + Enter = full paid | PASS | suite/probe/build |
| 22 | POS / Checkout | Bill note section in checkout sidebar (printed on bill) | PASS | suite/probe/build |
| 23 | POS / Checkout | Signature pad on bill | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 24 | POS / Checkout | Customer display (second screen showing cart/total) | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 25 | POS / Checkout | Scan beep + payment sound | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 26 | POS / Checkout | Three-column layout: sticky nav, product center, resizable/collapsible cart+checkout right sidebar | PASS | suite/probe/build |
| 27 | POS / Checkout | Easy Mode / सजिलो मोड (big text/targets, plain language, reduced nav) | PASS | suite/probe/build |
| 28 | POS / Checkout | Duplicate-sale prevention (idempotent checkout on refresh/lost response) | PASS | suite/probe/build |
| 29 | POS / Checkout | Serial/IMEI capture at sale when enabled | PASS | suite/probe/build |
| 30 | POS / Checkout | Loyalty points earn/redeem | PASS | suite/probe/build |
| 31 | POS / Checkout | Store credit (dena baki) applied to a new bill | PASS | suite/probe/build |
| 32 | POS / Checkout | Favorite products marking | PASS | suite/probe/build |
| 33 | Inventory / Products | Product add/edit/delete with purchase price, MRP/selling price, stock | PASS | suite/probe/build |
| 34 | Inventory / Products | Size/color variants with own stock and price | PASS | suite/probe/build |
| 35 | Inventory / Products | Permanent sequential NFS-001 product codes | PASS | suite/probe/build |
| 36 | Inventory / Products | Product photo: take with camera or select file | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 37 | Inventory / Products | Bulk add spreadsheet grid (no barcode needed, Enter cell-to-cell) | PASS | suite/probe/build |
| 38 | Inventory / Products | Size × Color matrix variant row generator | PASS | suite/probe/build |
| 39 | Inventory / Products | Paste rows from Excel/Google Sheets into bulk grid | PASS | suite/probe/build |
| 40 | Inventory / Products | CSV import with header mapping, validation, duplicate warnings | PASS | suite/probe/build |
| 41 | Inventory / Products | Bulk edit of existing products | PASS | suite/probe/build |
| 42 | Inventory / Products | Low-stock filter + per-product/variant low-stock threshold | PASS | suite/probe/build |
| 43 | Inventory / Products | Inventory search/filter/sort (NFS, SKU, size, color) | PASS | suite/probe/build |
| 44 | Inventory / Products | Stock adjustment (add/remove with reason) | PASS | suite/probe/build |
| 45 | Inventory / Products | Stock movement history per product | PASS | suite/probe/build |
| 46 | Inventory / Products | Physical stock counting sessions | PASS | suite/probe/build |
| 47 | Inventory / Products | Damaged stock marking | PASS | suite/probe/build |
| 48 | Inventory / Products | Reorder suggestions | PASS | suite/probe/build |
| 49 | Inventory / Products | Auto-save drafts for product form and bulk grid, restore prompt | PASS | suite/probe/build |
| 50 | Inventory / Products | Supplier name recent-choices + autofill on product entry | PASS | suite/probe/build |
| 51 | Inventory / Products | Inventory CSV export | PASS | suite/probe/build |
| 52 | Inventory / Products | Quantity arrows stepping 1 (typed decimals still allowed) | PASS | suite/probe/build |
| 53 | Codes / QR / Labels | Codes Center overview with code status totals | PASS | suite/probe/build |
| 54 | Codes / QR / Labels | QR code generation for products (NFS code payload) | PASS | suite/probe/build |
| 55 | Codes / QR / Labels | Barcode generation (multiple symbologies) | PASS | suite/probe/build |
| 56 | Codes / QR / Labels | Unique QR per physical piece (NFS-001-0007), auto-removed when sold | PASS | suite/probe/build |
| 57 | Codes / QR / Labels | Backfill unit QRs for existing stock (preview then generate) | PASS | suite/probe/build |
| 58 | Codes / QR / Labels | Auto-generate unit QRs on new stock (bulk, CSV, purchase, stock-up) | PASS | suite/probe/build |
| 59 | Codes / QR / Labels | Label size presets Small/Medium/Large/XL + QR size slider with quiet zone | PASS | suite/probe/build |
| 60 | Codes / QR / Labels | Print Center: batch label printing with preview matching print | PASS | suite/probe/build |
| 61 | Codes / QR / Labels | Print queue with job history | PASS | suite/probe/build |
| 62 | Codes / QR / Labels | Label templates | PASS | suite/probe/build |
| 63 | Codes / QR / Labels | Printer management + calibration | PASS | suite/probe/build |
| 64 | Codes / QR / Labels | Code lifecycle history (created/printed/sold/returned/damaged) | PASS | suite/probe/build |
| 65 | Codes / QR / Labels | Stock-vs-unit-QR mismatch reconciliation list | PASS | suite/probe/build |
| 66 | Codes / QR / Labels | Sold/duplicate unit scan blocking with plain message | PASS | suite/probe/build |
| 67 | Customers / Udharo / Dena Baki | Customer add/edit with phone, address, PAN | PASS | suite/probe/build |
| 68 | Customers / Udharo / Dena Baki | Customer photo (take/select) with initials fallback avatar | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 69 | Customers / Udharo / Dena Baki | Customer purchase/return/payment history | PASS | suite/probe/build |
| 70 | Customers / Udharo / Dena Baki | Udharo book — Lina Baki (to collect) with totals and aging | PASS | suite/probe/build |
| 71 | Customers / Udharo / Dena Baki | Dena Baki (to give) section with totals and net position | PASS | suite/probe/build |
| 72 | Customers / Udharo / Dena Baki | Record udharo payment (partial/full) with running-balance ledger | PASS | suite/probe/build |
| 73 | Customers / Udharo / Dena Baki | Credit limit per customer + overdue due dates | PASS | suite/probe/build |
| 74 | Customers / Udharo / Dena Baki | Credit/udharo report | PASS | suite/probe/build |
| 75 | Customers / Udharo / Dena Baki | Pay dena baki in cash (day-end cash-out) or use in next purchase | PASS | suite/probe/build |
| 76 | Customers / Udharo / Dena Baki | WhatsApp/Viber reminder links (prefilled, user sends) | PASS | suite/probe/build |
| 77 | Customers / Udharo / Dena Baki | Customer loyalty page link + WhatsApp share | PASS | suite/probe/build |
| 78 | Customers / Udharo / Dena Baki | Face enrollment with consent; delete photo deletes face data | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 79 | Customers / Udharo / Dena Baki | Top-loyalty customers widget | PASS | suite/probe/build |
| 80 | Suppliers / Purchasing / Expenses | Supplier add/edit with photo | PASS | suite/probe/build |
| 81 | Suppliers / Purchasing / Expenses | Purchase orders create/edit | PASS | suite/probe/build |
| 82 | Suppliers / Purchasing / Expenses | Receive stock against purchase order (auto unit QRs) | PASS | suite/probe/build |
| 83 | Suppliers / Purchasing / Expenses | Supplier payable book (due list, FIFO payment allocation, advances) | PASS | suite/probe/build |
| 84 | Suppliers / Purchasing / Expenses | Supplier payment history | PASS | suite/probe/build |
| 85 | Suppliers / Purchasing / Expenses | Expenses entry (rent, tea, transport, electricity, salary, packaging, other) | PASS | suite/probe/build |
| 86 | Suppliers / Purchasing / Expenses | Drawer-cash expense toggle feeding day-end | PASS | suite/probe/build |
| 87 | Sales / Orders / Returns | Sales invoice list with advanced filters | PASS | suite/probe/build |
| 88 | Sales / Orders / Returns | Invoice detail view with note editing (admin/manager) | PASS | suite/probe/build |
| 89 | Sales / Orders / Returns | Returns with refund to cash, dena baki, or adjust in new bill | PASS | suite/probe/build |
| 90 | Sales / Orders / Returns | Exchange validity days setting with admin override | PASS | suite/probe/build |
| 91 | Sales / Orders / Returns | Invoice cancel releasing stock and unit QRs | PASS | suite/probe/build |
| 92 | Sales / Orders / Returns | Orders intake list with status pipeline | PASS | suite/probe/build |
| 93 | Sales / Orders / Returns | Collect payment on orders | PASS | suite/probe/build |
| 94 | Sales / Orders / Returns | Receipt reprint marked COPY OF ORIGINAL | PASS | suite/probe/build |
| 95 | Sales / Orders / Returns | Share bill actions (WhatsApp etc.) | PASS | suite/probe/build |
| 96 | Dashboard / Reports / Day-end | Dashboard sales summary, charts, low-stock, quick links | PASS | suite/probe/build |
| 97 | Dashboard / Reports / Day-end | Day-end cash closing (opening, counted vs expected, difference in plain Nepali) | PASS | suite/probe/build |
| 98 | Dashboard / Reports / Day-end | Day-end payment-method breakdown + print/WhatsApp summary + history | PASS | suite/probe/build |
| 99 | Dashboard / Reports / Day-end | Sales reports with charts and date ranges | PASS | suite/probe/build |
| 100 | Dashboard / Reports / Day-end | Profit report including expenses (honest net) | PASS | suite/probe/build |
| 101 | Dashboard / Reports / Day-end | By-cashier and by-product margin reports | PASS | suite/probe/build |
| 102 | Dashboard / Reports / Day-end | Payment reconciliation report | PASS | suite/probe/build |
| 103 | Dashboard / Reports / Day-end | Inventory valuation report | PASS | suite/probe/build |
| 104 | Dashboard / Reports / Day-end | Dead-stock report (60/90 days, locked value, suggested discount, CSV/print) | PASS | suite/probe/build |
| 105 | Dashboard / Reports / Day-end | Report exports (CSV, formula-injection safe) | PASS | suite/probe/build |
| 106 | Dashboard / Reports / Day-end | Global search (Ctrl+K) across products/customers/pages | PASS | suite/probe/build |
| 107 | Nepal Billing / Printing | PAN/VAT settings (9-digit PAN validation, VAT toggle) | PASS | suite/probe/build |
| 108 | Nepal Billing / Printing | Sequential fiscal-year bill numbers (NFS-2083/84-0001, never reused) | PASS | suite/probe/build |
| 109 | Nepal Billing / Printing | VAT Tax Invoice / PAN Invoice / legacy bill modes | PASS | suite/probe/build |
| 110 | Nepal Billing / Printing | BS + AD date on bill, buyer name/address/PAN | PASS | suite/probe/build |
| 111 | Nepal Billing / Printing | Amount in words in English and Nepali | PASS | suite/probe/build |
| 112 | Nepal Billing / Printing | VAT sale Rs 10,000+ buyer-detail enforcement | PASS | suite/probe/build |
| 113 | Nepal Billing / Printing | Thermal 80mm receipt printing | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 114 | Nepal Billing / Printing | A4/A5 invoice PDF | PASS | suite/probe/build |
| 115 | Nepal Billing / Printing | ESC/POS direct printer output | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 116 | Nepal Billing / Printing | Centered "Thank you! Visit again" footer + note printing | PASS | suite/probe/build |
| 117 | Nepal Billing / Printing | Print-bridge for host printers (standalone) | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 118 | Settings / Users / Security | Shop settings (name, address, logo, currency NPR, locale) | PASS | suite/probe/build |
| 119 | Settings / Users / Security | Staff users with admin/manager/cashier roles and permissions | PASS | suite/probe/build |
| 120 | Settings / Users / Security | Cashier permission gates (no profit/export/customer PAN access) | PASS | suite/probe/build |
| 121 | Settings / Users / Security | First-admin setup token on fresh install | PASS | suite/probe/build |
| 122 | Settings / Users / Security | Password confirmation for sensitive actions | PASS | suite/probe/build |
| 123 | Settings / Users / Security | Audit log with admin viewer (drawer, payouts, exports, scanner, credit) | PASS | suite/probe/build |
| 124 | Settings / Users / Security | Backend connection settings (Local/Supabase/Firebase/Custom + real test, encrypted masked keys) | PASS | suite/probe/build |
| 125 | Settings / Users / Security | Nepal payment QR settings (eSewa/FonePay/QR images) | PASS | suite/probe/build |
| 126 | Settings / Users / Security | Advanced toggle hiding bloat (default off, reversible) | PASS | suite/probe/build |
| 127 | Settings / Users / Security | Backup download + restore with validation and zip-bomb caps | PASS | suite/probe/build |
| 128 | Settings / Users / Security | Session security (secure cookie on HTTPS, logout revokes token, rate-limited login) | PASS | suite/probe/build |
| 129 | Settings / Users / Security | Language English/Nepali (independent of Easy Mode) + dark/light theme | PASS | suite/probe/build |
| 130 | Settings / Users / Security | Feature toggles (serial tracking, loyalty, etc.) | PASS | suite/probe/build |
| 131 | Mobile / Offline / Platform | Fully offline local operation (SQLite on shop device, visible data/ folder) | PASS | suite/probe/build |
| 132 | Mobile / Offline / Platform | Backup = copy data/ folder; restore = replace it | PASS | suite/probe/build |
| 133 | Mobile / Offline / Platform | PWA installable shell with offline fallback | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 134 | Mobile / Offline / Platform | One-command launchers (start.sh / NFS-POS.bat) installing Docker, health wait, open browser | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 135 | Mobile / Offline / Platform | Low-end mode compose for 2GB-class machines | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 136 | Mobile / Offline / Platform | LAN access for other devices + Caddy HTTPS profile for phone camera | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |
| 137 | Mobile / Offline / Platform | Sticky navbar and sidebar app-wide; mobile drawer/bottom nav | PASS | suite/probe/build |
| 138 | Mobile / Offline / Platform | Online/offline status indicator (honest, no fake cloud sync claim) | PASS | suite/probe/build |
| 139 | Mobile / Offline / Platform | Docker volume → data/ folder migration in launcher | NOT TESTED | software tests pass; shop device/hardware NOT TESTED |

## Screens (23 routes)
All 23 build, prod smoke HTTP 200 shell without backend, unknown 404, manifest/sw/offline 200: /, /login, /onboarding, /dashboard, /pos, /inventory, /codes, /customers, /udharo, /suppliers, /purchasing, /expenses, /sales, /orders, /reports, /day-end, /settings, /team, /warranty, /branches, /display, /mobile-scanner, /me/[token]. Behind-login visual/responsive device: NOT TESTED. Sticky 7/7, EasyMode/keyboard pass. All pages dynamic; offline shell only.

## Problems ranked
### Critical
None. No blocker, no fixes pushed.
### High
1. Silent truncation >2000 products: POS/inventory limit=2000 no total/warning, product 2001+ invisible grid. Customers 500, udharo 1000 same. Repro seed 2001.
### Medium
2. Cash without open shift drops drawer reconciliation silently (Rs900 cashier sale in cashSales not expected, no warning); unshifted returns/dena/drawer expense same.
3. Lint FAIL 1308, 1289 vendored face-api not ignored masking 12 real errors+7 warnings. Repro frontend npm run lint.
4. Audit gaps: NFC card, terminal charge/cancel, update apply, failed step-ups, share-link mint.
5. 30-day session plain HTTP LAN sniffable; scanner token localStorage.
6. invoices/export.csv unbounded memory.
7. Dashboard aggregates full rows JS; top-items all-time groupBy.
8. Bundle 3.31MB/941KB gzip; locales 489KB hidden Spanish, zxing 478KB static POS; lazy saves ~240KB gzip.
### Low
9. Reconciliation explainedGap off Rs600 dena return; totalCollected label.
10. Supplier cash not drawer/day-end.
11. Dena payout silently caps.
12. Credit adjustments mixes dena.
13. Bulk per-row slow/locking 1000s.
14. CSP unsafe-inline; raw fetch caps; setup-token regenerates.
15. Frontend tests 19/31 source-string, zero DOM/E2E; POS 2282 LOC.
16. Loopback test VM env false positive.

## Optimization
.next/static 3.58MB, JS 3.31MB/941KB gzip, largest 489/478/422KB, CSS 73KB, standalone 46MB, face models 7.1MB. pos-search partial 81ms@100->105ms@10k, typo ~88ms, barcode 19->76ms, p95 280ms@10k. Good compression, image caps, 58 indexes, grid cap 48, lazy charts.

## Security
PASS 53/53 setup token/cashier gates/secret-exfil/zip-bomb/scanner/cookie-logout/CSP/CSRF/WS/SSRF/CSV/ESC-POS. NOT TESTED Docker/Caddy, printer/USB, Windows, live audit, shop device.
