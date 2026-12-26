# 40c — Audit Cluster C: POS Checkout, Codes Center, Nepal Payments, Vertical E2E

Date: 2026-12-26. Scope: `backend/src/lib/codes/**`, `backend/src/routes/codes.js`,
`backend/src/lib/{checkout,settlement,pricing,nepalPayments,paymentQr,posSearch}.js`,
frontend POS/Codes files, related tests. Not pushed. Other clusters' areas untouched
(two verified bugs there are reported, not fixed — see Remaining).

## Method

- Vertical E2E HTTP harness (throwaway, `/tmp/clusterC-e2e.js`): fresh temp SQLite DB
  (`prisma migrate deploy`), real backend process, seeded admin/cashier/supplier/customer/
  products (incl. variants), then 68 asserted checks over HTTP: login/roles, product+variant
  create, purchasing receive, POS search (barcode/SKU/NFS/typo/name/variant-attr) + scan
  (barcode/variant/NFS/QR-JSON/404), checkout cash/card/eSewa/FonePay/QR/split, disabled-method
  guard, idempotency retry + key-reuse probe, stock-once, concurrent same-key ×8, stock race
  (stock=3, 6 buyers), due sale + settle, returns + duplicate block, exchange pay-more/refund +
  duplicate block, orders lifecycle (external create/dedup/board/by-code/PACKING→READY/collect/
  re-collect/cancel), reports (overview/compare/gstr1/tax-csv/analytics), shifts open/close,
  codes generate/reserve/consume/PDF/history/print-job idempotency (sequential + concurrent ×6,
  reprint ×6), Nepal QR upload ×3, backup-endpoint probe, perf seed of 2,000 extra products
  (2,006 total, all with NFS codes), backend restart persistence, PWA shell by code.
- Pre-fix run: **63 PASS / 5 FAIL**. Post-fix final run: **66 PASS / 2 FAIL** — both remaining
  FAILs are verified bugs outside cluster C's fix scope (shift expectedCash, products list at
  scale), detailed under Remaining.
- Concurrency: same checkoutKey ×8 → all 201, one invoice id, stock deducted once. Stock race
  stock=3 ×6 buyers → exactly 3×201 + 3×409, final stock 0 (never negative). Codes job create
  same idempotencyKey ×6 → 1×201 + 5×200, one job. Reprint same key ×6 → one job.
- Perf (final run, 2,006 products, medians of 9 / checkout 7; an earlier run was ~2× faster,
  so treat as order-of-magnitude on this shared VM): search barcode 16.3 ms, name-partial
  64.0 ms, typo 18.1 ms, empty/suggestions 9.3 ms; checkout cash 18.3 ms; codes PDF 5 labels
  205 ms, 100 labels 183 ms (71,778 bytes); invoice A4 PDF 78 ms.
- Offline: backend killed and restarted on the same DB — login, invoice count, stock, Nepal
  settings + QR image file, and checkoutKey retry (same invoice, no new bill) all persisted.
  PWA by code (`frontend/public/sw.js`): precaches offline.html/manifest/icons/logo, navigations
  network-first with cached-page then offline.html fallback, static assets cache-first, `/api/*`
  network-only (never cached; failed GET returns synthetic 503 `BACKEND_UNREACHABLE`), no
  skipWaiting until user accepts update. Billing itself needs the backend — by design.
- BLOCKED (hardware): barcode scanner, label/receipt printer, camera scan — NOT TESTED.
  Bridge-absent behaviour verified instead (status `connected:false`, printer test 503).

## Module: POS Checkout

| Field | Detail |
|---|---|
| Module | POS Checkout (posSearch, checkout, pricing, settlement, frontend POS) |
| Features Reviewed | Search ranking barcode/SKU/NFS/id/name/partial/attribute/typo, scan payloads, cash/card/split tender, change, non-cash cap, variant sale, item+cart discount math, loyalty, checkoutKey idempotency (sequential/concurrent/reuse), stock race, frontend key fingerprint |
| Working | 17/17 counted E2E checks post-fix; search kinds exact, cashier NFS resolves with code stripped, split rows net of change, concurrent key/race correct |
| Failed | Pre-fix: checkoutKey reused with a different cart silently returned the original invoice (201). Pricing unit probes: loyalty over-burn, line-total rounding (below) |
| Missing | None in scope. Dynamic-QR/gateway confirmation is Nepal Payments (manual confirm by design) |
| Bugs | (1) Same checkoutKey (or externalRef) + different goods → old invoice returned, new goods never sold/deducted, cashier sees success. (2) Loyalty: redeeming 100 pts at Rs.10/pt on a Rs.100 bill burned all 100 pts (10 cover it); pointValue=0 burned points for Rs.0. (3) Prorated cart discount: sum of line totals was 1 paisa off bill total in 5,860/20,000 random carts (~29%). (4) Frontend checkout fingerprint omitted pointsRedeemed/refundMode/gstin/payCurrency/terminalPaymentId, so editing those after a lost response reused the key |
| Root Cause | (1) Dedup lookup returned prior invoice without comparing the bill. (2) Discount capped at bill total, points deducted uncapped. (3) Each prorated line rounded independently. (4) Fingerprint field list incomplete |
| Files Modified | `backend/src/lib/checkout.js`, `backend/src/lib/pricing.js`, `frontend/lib/quote.ts`, `frontend/app/(app)/pos/page.tsx`, `backend/test/vertical-pos-codes.test.js` (new) |
| Fixes | (1) `assertSameBill`: dedup hit compares sold lines, returned lines, customer phone; mismatch → 409 "already used for a different bill" (all 4 dedup paths: checkoutKey/externalRef × pre-check/P2002). (2) Points capped at `ceil(total/pointValue)`, 0 when pointValue=0. (3) Rounding residue put on largest line; line totals always sum to subtotal−discount (mirrored in quote.ts tax proration). (4) Fingerprint includes the missing fields |
| Tests | New regression file: pricing property (3,000 seeded carts), loyalty caps, checkoutKey same-cart 201/same-id + different-cart 409/no-bill. Existing: pos-checkout, settlement, variants, search, lookup (in 44-test related run, all pass); frontend checkout-machine/pos-libs/settle (in 66-test run, all pass); `tsc --noEmit` clean |
| Results | E2E POS checks 17/17; different-cart probe now 409; concurrent key ×8 one invoice; stock race 3/6 succeed, stock 0 |
| Remaining | Dedup comparison intentionally excludes tender/discount amounts (tender may be re-sent); same goods + different discount under one key still returns original. Scanner/camera BLOCKED (hardware) |
| Completion % | 100% of counted checks (17/17 E2E + 2/2 new pricing unit tests). Counted only — not a whole-product claim |

## Module: Codes Center

| Field | Detail |
|---|---|
| Module | Codes Center (lib/codes/**, routes/codes.js, frontend codes) |
| Features Reviewed | Overview/list, generate, reserve+consume, validate/assign/duplicate, templates, calibration PDF, job create/idempotency/PDF/history/CSV, queue transitions, reprint, bridge-absent, scale at 2,006 NFS products |
| Working | 10/10 counted E2E checks post-fix; job/reprint idempotency holds under ×6 concurrency; PDF is `%PDF-`, history JOB_CREATED/PDF_GENERATED recorded, job stays READY after PDF |
| Failed | Pre-fix: `GET /api/codes/list?sort=lastPrintedAt` at 2,006 entries → 400 with raw Prisma P2029 text leaked in the error body |
| Missing | Real printer/bridge submission — BLOCKED (hardware); bridge-absent path verified |
| Bugs | (1) `lastPrintedMap` unchunked IN list >~1000 ids exceeds query-parameter limit. (2) Job transitions were read-then-write: concurrent resume+cancel could both succeed and resurrect a cancelled job to READY (pause+cancel both-200 is a legal sequence and still ends CANCELLED — verified). (3) PDF completion write could resurrect a job cancelled/paused during render |
| Root Cause | (1) sort=lastPrintedAt passes every entry to groupBy IN lists. (2)/(3) No compare-and-swap / conditional update on job status |
| Files Modified | `backend/src/routes/codes.js`, `backend/src/lib/codes/service.js`, `backend/test/vertical-pos-codes.test.js` |
| Fixes | (1) Chunk groupBy IN lists at 500; same chunking preventively in `ensureAllNfsMirrors` (not reproduced at 2,006 — overview was 200 pre-fix). (2) Transition via `updateMany` CAS on the read status; loser gets 409. (3) PDF completion `updateMany` excluding CANCELLED/PAUSED |
| Tests | New regression: 1,200 seeded NFS products → overview 200, list sort=lastPrintedAt 200; sequential pause/pause-409/resume/cancel/resume-409. Existing codes-center + nfs + sidebar-qr in 44-test run pass; frontend codes-ui in 66-test run pass |
| Results | E2E codes checks 10/10 incl. scale; 100-label PDF 183 ms |
| Remaining | Printer/scanner/camera BLOCKED. Error handler still returns raw Prisma message for P2029-class errors elsewhere (routes/codes `h()`), now unreachable via this path |
| Completion % | 100% of counted checks (10/10). Counted only |

## Module: Nepal Payments / Settings-payments

| Field | Detail |
|---|---|
| Module | Nepal Payments (nepalPayments, paymentQr, Settings > Payments, POS tender) |
| Features Reviewed | eSewa/FonePay/QR enable flags, partial settings PUT, QR image upload/fetch/delete-path guards, cashier/anon limits, disabled-method guard (single + split), non-cash overpay, analytics payment mix, restart persistence of QR file |
| Working | 6/6 counted E2E checks; disabled QR sale 400 with no invoice; uploads for all 3 methods stored as content-hash PNG, cashier can fetch, anon 401, cashier upload 403, non-image 400, unknown method (KHALTI) 400, anon settings expose no Nepal config; analytics mix shows CASH/CARD/ESEWA/FONEPAY/QR/SPLIT distinctly; QR survives backend restart |
| Failed | None |
| Missing | No gateway/dynamic QR — static merchant QR + manual cashier confirmation only (existing owner decision, audit 34). No HTTP backup endpoint (see Remaining) |
| Bugs | None verified in this module |
| Root Cause | — |
| Files Modified | None |
| Fixes | None needed |
| Tests | Existing nepal-payments + upi-removed in 44-test backend run pass; frontend nepal-payments in 66-test run pass; E2E above |
| Results | eSewa/FonePay/QR/split sales recorded with correct payment rows; split cash over-tender change netted |
| Remaining | Merchant-API/dynamic QR only if owner returns with credentials via secure entry (never chat) |
| Completion % | 100% of counted checks (6/6). Counted only |

## Module: Sales / Returns / Exchange backend

| Field | Detail |
|---|---|
| Module | Sales/Returns/Exchange backend (invoices, returns, exchange, due/settle, orders, reports, shifts as exercised) |
| Features Reviewed | Due shortfall sale, settle partial/over-cap/history/zero-400, return restock+refund, duplicate/over-return block, exchange pay-more/refund/duplicate block, orders lifecycle, reports endpoints, shift open/movement/close/variance |
| Working | 14/15 counted checks: returns restock + Rs.500 refund, over-return 409, exchange duplicate 409, orders collect bills unpaid + stock −2 + re-collect 409, cancel + invalid transition 409, reports all 200 (bad month 400), shift close variance 0 at reported expected |
| Failed | Shift `expectedCash` wrong in mixed-tender day: reported Rs.9,780 vs true drawer Rs.10,280 (excl. settle-due, whose method isn't recorded) |
| Missing | Settle-due records no payment method, so drawer reconciliation can't include it. No HTTP backup endpoint |
| Bugs | Shift totals (`routes/shifts.js`, outside cluster C fix scope — reported, not fixed): cashSales counts only `paymentMethod=CASH` invoices, ignoring split-tender cash rows (Rs.1,000 in this run); cashRefunds counts only exchange `refundMode=CASH`, ignoring standalone `/api/returns` cash refunds (Rs.500). Net −Rs.500 here; sign/magnitude vary by mix |
| Root Cause | `shiftTotals` derives cash from invoice summary fields instead of `InvoicePayment` rows + `Return` records |
| Files Modified | None (out of scope) |
| Fixes | None applied. Recommended for owning cluster: sum InvoicePayment CASH rows for shift invoices, subtract Return rows with refundMethod=CASH in shift window (needs shift linkage or timestamp window), record settle-due method |
| Tests | Existing exchange + api-adjacent suites in 44-test run pass; E2E probe documents the exact figures |
| Results | 14/15 counted checks pass; the 1 failure is the shift bug above |
| Remaining | Shift expectedCash fix (other cluster); settle-due method field (schema); backup endpoint absent — `GET /api/settings/backup`, `GET/POST /api/backup` all 404; backup exists only in desktop datastore (`backend/src/desktop/datastore.js` createBackup/dbtool), NOT TESTED here |
| Completion % | 93% of counted checks (14/15). Counted only |

## Cross-cutting vertical results

- Auth/roles: register, wrong-password rejection, admin/cashier login, cashier blocked from
  codes/reports/product-create/settings-PUT (403), anon 401 — all pass.
- Purchasing: supplier, PO create + PDF, receive + stock increment, over-receive blocked — pass.
- Products at scale (out of scope, verified FAIL): `GET /api/products` at 2,006 products →
  500 (Prisma P2029, `include: variants` with default take=2000 in `routes/products.js`).
  POS search is unaffected (bounded candidates), but any screen listing products breaks past
  ~1,000 products. Owning cluster: chunk/paginate the variants include or lower default take.
- Restart persistence and PWA shell: pass (see Method).
- Test runs: new `backend/test/vertical-pos-codes.test.js` 3/3; related backend suites
  (pos-checkout, codes-center, nepal-payments, exchange, settlement, variants, search, lookup,
  nfs, upi-removed, sidebar-qr) 44/44; frontend (checkout-machine, codes-ui, nepal-payments,
  pos-libs, settle, pwa) 66/66; `tsc --noEmit` clean. Full backend suite not run (other
  clusters active in the same tree).

## Files changed by cluster C

- `backend/src/lib/checkout.js` — idempotency-key bill comparison (409 on mismatch)
- `backend/src/lib/pricing.js` — loyalty point cap, line-total rounding reconciliation
- `backend/src/routes/codes.js` — chunked lastPrintedMap, CAS job transitions, PDF no-resurrect
- `backend/src/lib/codes/service.js` — chunked mirror-backfill IN list (preventive)
- `frontend/lib/quote.ts` — tax proration mirror of pricing reconciliation
- `frontend/app/(app)/pos/page.tsx` — checkout fingerprint completeness
- `backend/test/vertical-pos-codes.test.js` — new regression tests (3)
- `AUDIT_REPORTS/40c-audit-pos-codes-vertical.md` — this report

Not pushed, per instructions.
