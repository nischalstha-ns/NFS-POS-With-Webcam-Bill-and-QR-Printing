# 52 — Master bug / UI / feature prompt: point-by-point audit (2026-12-29)

Nischal's complete bug analysis + UI/UX + feature requirements prompt, audited
against current code in 4 parallel areas, then integrated. Detail reports:
`52-checkout-reliability-duplicates.md` (area 1),
`area3-inventory-credit-sales.md` (area 3),
`53-security-reports-offline-performance-features.md` (area 4); area 2
(product grid) summarized below. Status per item: ALREADY DONE (evidence) /
FIXED NOW / ROADMAP (reason). Nothing pushed by this job — parent pushes
after full recheck.

## 1. Observed duplicates BUG-001..006 — all resolved
- 001 FIXED: scan/empty/review toasts duplicated the aria-live banner; toasts
  removed, one aria-live copy of "last scanned".
- 002 ALREADY DONE by design: banner/cart/search are distinct regions; no
  second copy remains after 001. Intentional cart quantities preserved.
- 003 FIXED: closed checkout drawer was only translated off-screen (still
  focusable/extractable below lg) → `invisible lg:visible`; mobile total bar
  is the intentional responsive copy.
- 004 FIXED: shop name 3× in AppShell → topbar is a Settings icon link;
  closed mobile sidebar invisible below lg.
- 005 FIXED: keyboard hint rendered twice → one render (+ `?` help dialog
  already existed).
- 006 FIXED: selected payment method 3× (badge+button+footer) → single
  aria-pressed button copy.

## 2. Critical checkout BUG-007..020
Proven by new `backend/test/checkout-reliability.test.js` +
`frontend/test/checkout-reliability.test.ts`:
- ALREADY DONE + tested: 007 duplicate sales (5 parallel one key → 1 invoice,
  stock once; + synchronous in-flight guard), 008 variant oversell race
  (201/409, duplicate lines aggregated), 009 change calc, 010 split mismatch
  400s, 011 sale+stock atomicity rollback, 014 invalid qty 400s (fractional
  kg OK), 016 variant deduction sibling untouched, 017 invoice numbers unique
  under parallel checkout, 018 return proration + duplicate/concurrent refund
  refused, 019 gateway honesty (static QR manual confirm, no fake gateway
  status; disabled method 400).
- 012 FIXED: checkoutKey was memory-only — refresh/lost response could
  double-bill; key+fingerprint now persist in cart draft incl. during
  PAYMENT_PROCESSING.
- 013 FIXED: restored cart revalidated (price/stock refresh, qty clamp, drop
  deleted), buyer PAN/address preserved in draft parse.
- 015 FIXED: percent discount >100 silently capped → rejected server-side,
  clamped in UI; caps/permissions already enforced.
- 020 FIXED: empty-cart Continue enabled → disabled with reason; server 400s.
- ROADMAP: true offline sync queue (local-first by design), dynamic gateway
  confirmation (needs merchant API credentials).

## 3. POS UI UI-001..010 + Responsive + Search (area 2)
- FIXED NOW: product grid in center workspace (Grid/List toggle persisted per
  user), category chips, in-stock filter, price/name/stock sort, product
  cards (image aspect-reserved + fallback, name clamp, price/from-price,
  stock, size/color chips, low-stock + out-of-stock badges, Add), responsive
  container-query columns 4/3/2/1, quick-access All/Recently/Frequently/
  Favorites (star, per-user), live grid search across name/barcode/SKU/NFS/
  category/variant, distinct empty/error states + retry, roving-tabindex
  arrow keyboard + Enter add, hover=focus highlight, aria labels/live count,
  reduced-motion, render cap 48 + show-more. Adds via existing `addToCart`
  (variant picker/serial/stock caps/step Enter unchanged).
- ALREADY DONE: three-column layout, sticky resizable checkout sidebar +
  drawer, cart item cards/qty/summary/Grand Total footer, collapsible
  customer (PAN validated), payment method redesign (Cash/Card/eSewa/
  Fonepay/QR/Split + udharo), ranked server search, scanner duplicate
  protection + unknown-code errors + camera/mobile scanner.
- ROADMAP: brand search (no Product.brand field — matcher ready), recent-tab
  starvation at ≥50 frequent (needs split endpoint), catalog >2,000 client
  cap (server pagination/virtualization), favorites cross-till sync.

## 4. Inventory INV-001..006
- ALREADY DONE: 001 variant stock, 006 Codes labels/print jobs.
- FIXED NOW: 002 stock movement history (previous/new/delta/reason/reference/
  user/time; recorded sale/return/cancel/purchase/order/API/opening/manual/
  bulk/variant/damage/count; Inventory → Stock history), 003 per-product +
  per-variant low-stock thresholds + tab + threshold-aware dashboard KPI,
  004 physical stock counting sessions (snapshot, discrepancy, admin complete
  preserving sales during count, COUNT_ADJUST movements), 005 damaged stock
  mark/restore/write-off held outside sellable stock.
- Gap noted: CSV/bulk-entry import opening stock not movement-recorded.

## 5. Udharo CREDIT-001..005
- ALREADY DONE: 002 partial repayment (now records who took payment).
- FIXED NOW: 001 credit limits enforced server-side (409, admins bound),
  003 customer ledger (purchases/repayments/refunds/adjustments, running
  balance, legacy-drift flag, admin adjustment), 004 due dates + overdue
  FIFO list, 005 credit report (outstanding/overdue/over-limit/given/repaid)
  + Udharo panel.

## 6. Sales SALES-001..005
- ALREADY DONE: 002 receipts (thermal/PDF/reprint COPY), 003 return by
  invoice, 004 admin cancel (now writes CANCEL movements).
- FIXED NOW: 001 hold/resume multiple named carts (per-cashier, 24h expiry,
  atomic resume claim, live re-price/stock check; POS Hold button + panel
  mounted at integration), 005 advanced sales filters
  (invoice/customer/cashier/product/payment/status/date/due/min-max + totals).

## 7. Offline OFFLINE-001..005
- ALREADY DONE: 001 durable local SQLite in visible `data/`, 004 status dot.
- FIXED NOW: honest offline status endpoint/panel (local mode, no fake sync
  queue, DB integrity/size, last backup), admin+password backup download,
  restore validate → stage → boot-apply with current data preserved,
  cancel-staged. Conflict rule documented: one DB is truth, tills share LAN
  backend, installs never merge.
- ROADMAP: cloud sync queue/conflict engine (only with a real sync design).

## 8. Security SEC-001..005
- FIXED NOW: 001 manager role (fixed matrix: discount/returns/reports/
  inventory/customers/orders/purchasing; admin-only staff/settings/backup/
  audit/cancel; promotion forces matrix, demotion resets), 003 audit log
  (explicit + central mutation middleware, secrets stripped, admin UI in
  Settings > Staff), 004 report invalid-date rollover → 400.
- ALREADY DONE: 002 sensitive-action gates (refund password, discount cap,
  cancel admin+password+reason; price/stock attribution via audit, password
  step-up recommended), 005 auth/session (httpOnly, tokenVersion revocation,
  step-up budget).

## 9. Reports REPORT-001..005
- ALREADY DONE: sales overview/daily, gross→net profit with expenses,
  dead-stock, day-end reconciliation.
- FIXED NOW: sales by cashier, full by-product margins, payment
  reconciliation (billed vs collected per tender incl. splits, gap
  explained), inventory valuation (cost/retail/potential profit by category,
  damaged separate), inventory CSV export.

## 10. Performance PERF-001..006
- Verified: search 10k products median 12ms barcode / 25ms partial / 19ms
  typo; list/render caps; images 800px/800KB; large cart 200 lines 626ms
  exact totals; grid render cap. NOT TESTED: low-end shop hardware.

## 11. Features FEATURE-001..010
- ALREADY DONE: 002 shifts/day-end, 004 loyalty, 006 bulk import (+ export
  added), 007 Nepali parity.
- FIXED NOW: 003 reorder suggestions (velocity, days of cover, suggested
  qty, est. cost).
- ROADMAP: 001 multi-register registerId (shared backend + per-user shifts
  work today), 005 bundles/combo (needs checkout line-expansion design in
  area-3 report), 008 multi-store (branch/hub base exists, hidden), 009
  gateway integrations (static QR by design until merchant credentials),
  010 AI forecasting (deterministic reorder first).

## 12. Testing checklist (section 14)
All items covered by existing + new suites except device-only ones:
receipt printing, label scanning, tablet/mobile visual, backup restore
across Docker restart, manager in real browser — NOT TESTED, owner device.
Full recheck evidence recorded in checklist point 66 after integration.

## Integration notes
- HeldCartsPanel mounted in POS with Hold button (integration fix: price
  field `sellingPrice`).
- i18n: 207 new keys added en/es/ne (posGrid, credit, heldCarts,
  inventoryOps, sales filters, audit, offline, reports.extra, role/team,
  pos.draftRevalidated) — parity 2446/2446/2446.
- Additive migrations: `20270103000000_inventory_credit_sales`,
  `20270104000000_area4_audit_log`.
