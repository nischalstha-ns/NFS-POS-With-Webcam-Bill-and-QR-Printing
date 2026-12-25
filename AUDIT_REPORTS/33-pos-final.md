# 33 — Smart POS Checkout: integration + final report

Date: 2026-12-25 · Reports: 30 audit/contracts, 31 backend, 32 frontend libs.
Status: **PASSED** for implemented scope; hardware items NOT TESTED below.

## What shipped (POS Checkout + supporting services only)

- **Enter-key state machine** (`lib/checkoutMachine.ts`, wired in POS page):
  IDLE → PRODUCT_SEARCH → PRODUCT_SELECTED/CART_READY → PAYMENT_REVIEW →
  PAYMENT_PROCESSING → PAYMENT_SUCCESS/FAILED. Scanner/search Enter adds
  only; cashier Enter opens the **full-screen payment review** (huge total,
  subtotal/discount/VAT/items/customer/method/received/change,
  `[ENTER: CONFIRM PAYMENT] [BACKSPACE: CANCEL / RETURN]`); Backspace
  cancels preserving cart/customer/discount/payment (digits typed in review
  set cash received, Backspace edits those first); final Enter submits once
  (machine + in-flight lock + server `checkoutKey` idempotency); Enter-repeat
  cannot double-submit; Backspace in text fields edits normally; F2/F3/F4
  switch method; failure keeps cart + review with error for safe retry;
  password-cancel (returns) returns to review.
- **Scanner**: existing HID pattern detector + no-suffix burst flush,
  double-fire guard (<250ms same code), scan feedback strip
  (image/name/variant/price/stock/qty), success/failure beep (toggle),
  invalid-code error without clearing cart, focus restored after sale /
  review cancel, scanner disabled while review/modals own the keyboard.
  NFS-code and QR-payload scan resolution added server-side.
- **Smart search**: `GET /products/pos-search` ranked exact barcode > SKU >
  NFS > product ID > exact name > prefix > partial/multi-word >
  category/variant > typo; frequent/recent suggestions on empty query;
  keyboard ↑/↓/Enter/Esc; rich results (image, SKU, barcode, NFS for admin,
  variant, price, stock); variant picker preserved.
- **Cart**: variant-aware merge, stock validation, item-level % discount UI
  (+ backend %/amount), cart discount, one totals engine mirrored
  frontend/backend (`quote.ts`/`pricing.js`, `settle.ts`/`settlement.js`),
  **draft persistence** (localStorage, versioned, 24h) across
  refresh/restart with restore notice + clear action.
- **Payments**: cash received/change/insufficient warning (incl. typing the
  amount inside review), UPI QR + honest confirm note, card terminal
  server-verified + confirm note, **split payment** (cash/UPI/card
  allocations, remaining/invalid feedback, change only from cash,
  `InvoicePayment` rows, stored method `SPLIT`), idempotent checkout,
  exactly-once inventory deduction in the existing transaction.
- **Customer**: name/phone search dropdown with autofill, visits/due/credit
  summary, walk-in default, auto-create on checkout as before, NFC card.
- **Exchange/return**: existing highlighted flow preserved (password
  confirm, duplicate-return prevention server-side, pay-extra/refund/even).
- **Devices**: camera picker (enumerate after permission, persisted),
  customer display now shows payment status (review/processing/done),
  receipt auto-print browser/USB + print-bridge architecture unchanged,
  payment sound + scan beep toggles. Native pole-display hardware:
  **BLOCKED** (browser cannot detect it; second-screen display is the route).
- **Offline**: all checkout paths local (SQLite + localStorage draft);
  no internet dependency added. i18n parity **1743/1743/1743** en/es/ne
  (+32 keys incl. `payment.split`).

## Tests (this VM, 2026-12-25)

- Frontend: **86/86 pass** (30 new: state machine incl. simulated 14-step
  Enter workflow through real detector+machine, scanner poll/duplicate,
  quote item discount, settle split, cart draft). `tsc --noEmit` clean,
  production build passes. ESLint on touched page: 1 pre-existing error
  (sound-init effect) + 2 pre-existing warnings remain; new code clean.
- Backend: **126/127 pass** full suite (1 pre-existing VM fake-IP loopback
  failure, environmental); new `pos-checkout.test.js` 4/4 (idempotency
  exactly-once, split math/rejections, item discount + cashier cap,
  search ranking, NFS/QR scan). Migration additive, fresh deploy tested.
- Perf (median ms, real HTTP): 10,000 products — exact barcode 12.9,
  partial name 56.7, typo 79.8, suggestions 7.3 (full table in 31).
- Regression: other modules untouched except additive checkout/search/
  display-status paths; full backend suite + frontend build cover them.

## Acceptance checklist

[x] Scanner pattern detection + no-suffix + duplicate guard
[x] Ranked smart search + keyboard nav + suggestions
[x] Autofill (product + customer), variant/stock validation
[x] Instant cart, item+cart discount, VAT-inclusive totals, draft restore
[x] Full-screen payment review, dominant total
[x] Backspace returns to cart with everything preserved
[x] Final Enter completes payment exactly once (idempotency key)
[x] Scanner Enter cannot finalize
[x] Split payment, cash change/insufficient, UPI/card honesty
[x] Exchange/return preserved, duplicate returns prevented
[x] Offline checkout (local DB; no new network dependency)
[x] Reports 30–33 + checklist

## NOT TESTED / BLOCKED

- Real USB/Bluetooth scanner, no-suffix scanner hardware, camera on device,
  receipt printer, customer-display hardware (BLOCKED in browser),
  audible beep, visual layout check, 2GB shop hardware, populated-DB
  migration upgrade, FX+split combination, UPI QR inside split mode
  (cashier uses single-UPI for QR), shift `cashSales` excludes cash portion
  of SPLIT bills (recorded in InvoicePayment; follow-up decision for owner).
