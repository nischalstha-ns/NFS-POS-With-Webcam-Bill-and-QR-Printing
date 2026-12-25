# 30 — Smart POS Checkout: Phase 1 audit + frozen contracts

Date: 2026-12-25 · Scope: POS Checkout + necessary supporting services only.
Status: **PASSED** (audit complete before code changes; findings below drive 31–33).

## Existing architecture (verified by reading code)

- Frontend: Next.js 16.5 / React 19, POS at `frontend/app/(app)/pos/page.tsx`
  (~975 lines, single component). Backend: Express 5 + Prisma 7 + SQLite,
  checkout in `backend/src/lib/checkout.js` (`performCheckout`, one
  `$transaction`: stock, serials, returns, credit, due, loyalty, VERI*FACTU).
- Scanner: `frontend/lib/scanDetector.ts` (pure, unit-tested) + 
  `hooks/useBarcodeScanner.ts` (window keydown capture, strips leaked chars
  from focused inputs). HID wedge detection by burst timing (avg gap ≤45ms,
  suffix Enter/Tab ≤600ms, post-scan quiet 800ms, recent-typing guard 2s).
  Camera: ZXing `CameraScannerModal` (all formats, TRY_HARDER, permission +
  insecure-context errors handled; **no camera-device selection**).
- Scan lookup: `GET /products/scan/:code` = barcode → SKU → variant barcode;
  then NFC customer card. **No NFS-code or QR-payload resolution.**
- Manual search: `GET /products?q=` contains-match on name/barcode/category
  only, name-ordered, take 2000; UI shows 8, click-only (**no keyboard nav,
  no ranking, no SKU/NFS/variant/brand search, no suggestions**).
- Cart: variant-aware lines (`productId:variantId`), serial units, fractional
  qty + scale, stock caps honoring `allowNegativeStock`, exchange/returns
  netted on same bill (password-confirmed), store credit, old-due clearing,
  loyalty, FX cash tender, UPI QR, card terminal (server-verified),
  customer display (BroadcastChannel + `/api/display/state`), payment sound
  (chime + speech, toggle persisted), auto receipt print (browser/USB),
  cash drawer kick. Totals: `frontend/lib/quote.ts` mirrors
  `backend/src/lib/pricing.js`; settlement `frontend/lib/settle.ts` mirrors
  `backend/src/lib/settlement.js` (GST/VAT is MRP-inclusive, backed out).
- Discounts: standing per-product discount + cart-level %/amount with
  permission + per-cashier cap enforced server-side. **No item-level manual
  discount.**
- Payments: single method CASH/UPI/CARD. **No split payment.** Cash change /
  shortfall-to-due handled. Idempotency exists only for API bills
  (`apiKeyId+externalRef`); **POS double-submit relies on UI flag only** —
  a retried POST can create a second invoice + second stock deduction.
- Customer: phone lookup + NFC card + auto-create on checkout when name+phone
  given. **No name search/autofill dropdown at POS.**
- Keyboard today: deliberate human Enter (non-editable target) calls
  `finalizeSale()` **directly** — no payment-review stage, no Backspace
  cancel, no explicit state machine. Scanner Enter is already safely
  separated by the detector. Enter-repeat is guarded in detector + 
  `isCheckingOut`, but there is no server idempotency backstop.
- Cart state: React state only — **refresh/navigation loses the cart**.
- Offline: all data local (SQLite backend on shop device); PWA shell caches
  UI, `/api` network-only. No internet needed for checkout paths audited.
- Indexes: Product name/category; barcode/sku/nfsCode/variant-barcode unique.
  No brand field exists (category is the closest attribute).

## Bugs / gaps vs master prompt (priority order)

1. **No payment-review stage / state machine** (core ask). Enter finalizes.
2. **No POS idempotency key** — duplicate invoice/stock risk on retry.
3. Search ranking/priority, keyboard nav, suggestions, NFS/QR scan missing.
4. No cart persistence across refresh/restart.
5. No split payment; no item-level discount.
6. No scan feedback panel (name/image/price/stock/qty) or scan beep;
   invalid-code error is toast-only (cart preserved — good).
7. No-suffix scanners unsupported (burst never flushed without Enter/Tab);
   no duplicate-scan (double-fire) guard; focus not managed (search input
   not auto-focused/refocused after sale).
8. Camera device selection missing. Customer name search missing.

## Honest limitations (not faked)

- Browsers cannot uniquely identify USB HID scanners; pattern detection is
  the reliable route (already the design). Bluetooth HID looks identical.
- UPI/card external confirmation: only terminal-verified card is confirmed
  server-side; UPI QR is display-only, cashier confirms receipt manually —
  UI must say so, never auto-mark success.
- Customer display exists (second window/device); no native pole-display
  hardware detection in browser — BLOCKED for hardware, existing route kept.
- Receipt printer: existing browser/USB + print-bridge architecture kept;
  no new fake detection.

## Frozen contracts for implementation (31 backend, 32 frontend, 33 final)

### Checkout state machine — `frontend/lib/checkoutMachine.ts` (pure)
States: `IDLE, PRODUCT_SEARCH, PRODUCT_SELECTED, CART_READY,
PAYMENT_REVIEW, PAYMENT_PROCESSING, PAYMENT_SUCCESS, PAYMENT_FAILED`.
`transition(state, event) -> { state, action }`, action ∈
`none|open-review|close-review|submit|reset`. Events include
`SEARCH_STARTED, PRODUCT_ADDED, CART_EMPTIED, OPEN_REVIEW{canFinalize},
BACKSPACE{editable,reviewEntryActive}, CONFIRM{repeat}, SUBMIT_SUCCEEDED,
SUBMIT_FAILED, PASSWORD_CANCELLED, ESCAPE, RESET`.
Rules: CONFIRM only in PAYMENT_REVIEW and never on key-repeat; BACKSPACE
closes review only in PAYMENT_REVIEW, never when editing a text field,
and (review cash-entry refinement) first edits digits typed *in* review;
scanner/search Enter never reaches CONFIRM (detector + search handler own it).

### Totals — one engine
`quote.ts`/`pricing.js` extended identically with per-line manual discount
(`itemDiscountType/Value` on cart line; `discountType/discountValue` per
checkout item). Order: standing product discount → item discount → cart
discount (prorated) → loyalty. `discountAmount` = item+cart manual total
(permission cap applies to the sum). Line `total` after all prorations.
`settle.ts`/`settlement.js` extended for split tender: allocations
`payments:[{method,amount}]`; non-cash may not exceed collect total;
change only from cash over-tender; shortfall still becomes due (customer
required) exactly as today.

### Backend API additions (additive only)
- `POST /invoices` accepts `checkoutKey` (string 8–120, unique on Invoice;
  retry returns original invoice, `deduplicated:true` semantics internally),
  `payments` split allocations, per-item discount. New `InvoicePayment`
  rows record allocations (single-method sales record one row too).
  Migration `20261227000000_pos_checkout` additive (nullable column + table).
- `GET /products/pos-search?q=&limit=` → `{ results: [{...product,
  matchKind, variantId?}] }` ranked: exact barcode > exact SKU > exact NFS
  > exact product ID > exact name > name prefix > partial/multi-word >
  category/variant-attribute > typo-tolerant. Empty q → frequent + recent
  suggestions (`matchKind: frequent|recent`). NFS code stripped for
  non-admins as today (searching by it still resolves).
- `GET /products/scan/:code` also resolves NFS code and QR payloads
  containing an NFS code / product reference; existing order preserved.
- Customer search reuses existing `GET /customers?q=` (name/phone contains).

### Frontend behaviour
- Search input auto-focused; ↑/↓/Enter/Esc; rich results (image, name, SKU,
  barcode, NFS if admin, variant, price, stock); empty-query suggestions.
- Scan feedback strip + optional beep (success/failure tones, same sound
  toggle family, persisted); invalid code error keeps cart.
- No-suffix scanner flush (rapid burst + idle) in detector; double-fire
  guard (same code <250ms ignored once, legit re-scan after that adds qty).
- Cart draft persisted to localStorage (versioned, 24h expiry), restored on
  load with clear-draft action; cleared on successful sale.
- Full-screen `PaymentReview` overlay: shop name, huge total (collect or
  refund), subtotal/discount/VAT/items/customer/method/received/change,
  `[ENTER: CONFIRM PAYMENT] [BACKSPACE: CANCEL / RETURN]`; digits typed in
  review set cash received; method switch buttons + F2/F3/F4.
- Finalize button + cashier Enter open review (never submit directly);
  final Enter submits once (machine + checkoutKey + in-flight lock);
  failure keeps cart + review with error; success clears, refocuses search.
- Split payment UI in payment card + review summary; customer name/phone
  search dropdown with autofill + visits/due/credit summary.
- Camera device picker (enumerate after permission, persisted choice).

## Roadmap
31 backend (search, scan, idempotency, split, item discount, migration,
tests, perf 100/1k/10k) → 32 frontend (machine, search UI, review screen,
persistence, split/customer/camera, i18n) → 33 integration, 14-step Enter
workflow test, regression, final report.
