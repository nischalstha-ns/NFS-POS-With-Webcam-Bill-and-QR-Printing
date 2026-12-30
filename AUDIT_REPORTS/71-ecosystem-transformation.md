# 71 — Ecosystem transformation: audit + gaps implemented (2026-12-30)

Owner ask (master prompt): audit existing (139 features, reports) and
implement gaps — POS modules, offline webcam/mobile LAN, backup/restore
integrity, hardware check, low-resource, checkout keyboard/duplicate
prevention, unique invoices, admin dashboard (revenue, profit, inventory,
low stock, best sellers, daily/weekly/monthly, staff transactions),
performance/security/tests, and the full docs set. Preserve working
behaviour. Do NOT push (push list only).

## Audit result
Already present and verified in reports 65/66 (139 features: 121 PASS /
0 FAIL / 18 NOT TESTED shop hardware) and 67–70: product/inventory,
barcode + QR scan (USB, camera, mobile LAN pairing), variants,
purchase/supplier/payables, sales, customer/udharo, billing, returns/
exchange, discount, VAT/PAN-format billing, reports/profit, stock alerts,
history, bulk entry/import, thermal + label printing, offline local
SQLite in visible `data/`, backup/restore with integrity validation,
step-wise Enter, duplicate-checkout prevention (`checkoutKey` unique),
unique invoice numbers, Nepal-only payments for new sales (UPI legacy
read-only), NodeDR AGPL notices intact. No working feature was rewritten.

## Gaps found and implemented
1. **Admin dashboard aggregate (was scattered across screens/endpoints).**
   `GET /api/reports/admin-dashboard` (reports permission): daily/weekly/
   monthly revenue + gross/net profit + bills with deltas (reuses
   `compare`/`totalsFor`, so numbers match Reports), inventory valuation,
   low-stock list (per-product threshold), best sellers 30 d, staff
   transactions 30 d, recent transactions. Dashboard page renders it
   (`frontend/components/AdminOverview.tsx`) only for reports-permitted
   users. i18n en/ne/es.
2. **Hardware / low-resource check (was absent).** `backend/src/lib/
   systemCheck.js`, exposed as `system` in `GET /api/offline/status` and
   shown in Settings → Offline & backup: CPU count, RAM, free disk on the
   data folder, Node/platform, `lowResource` flag + recommendations
   (use low-end profile < 3 GB RAM; free disk < 2 GB), configured printer
   method/width + cash drawer. Honest: webcam/USB/mobile scanners are
   reported `not-detectable-from-server` — a test scan/print on the real
   device is the verdict, never a faked "ok".
3. **Docs set (9 files missing).** ARCHITECTURE, INSTALLATION,
   DEVELOPMENT, DEPLOYMENT, SECURITY, API_DOCUMENTATION, DATABASE,
   TESTING, CHANGELOG added; README + CONTRIBUTING already existed and
   README now indexes the set. Docs state the honest limits: PAN/VAT
   format only (not IRD-approved, no CBMS), static-QR payments are
   cashier-confirmed, hosted copy is a shell (billing is local), deleting
   the project folder deletes `data/`.

## Tests
- New backend `test/admin-dashboard-system.test.js` (3): classify
  thresholds; end-to-end sale → dashboard periods/inventory/low/best/
  staff/recent exact; offline status system check honesty.
- New frontend `test/admin-overview.test.ts` (4): permission gating,
  endpoint use, offline panel rendering, i18n parity en/ne/es.
- Full recheck numbers: see final section below (filled after run).

## NOT TESTED (unchanged, hardware)
Real thermal/label printer, USB scanner, webcam, phone pairing, cash
drawer, shop PC, and Inventory-product recovery from the old Docker
volume (still unconfirmed — do not delete the old volume).

## Final recheck
- Frontend: 331/331 pass; `tsc --noEmit` clean; eslint clean on changed
  files; `next build` pass (29/29 routes).
- Backend: 254/255 pass. The 1 failure is the known VM fake-IP loopback
  test (`desktop.process`: reachable on 198.19.0.2 in this sandbox),
  unrelated to this change. A pagination socket flake under parallel
  build contention passed 2/2 when re-run alone.
