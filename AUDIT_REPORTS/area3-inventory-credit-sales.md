# Area 3 — Inventory / Credit (Udharo) / Sales

Migration `20270103000000_inventory_credit_sales` (additive only): per-product
+ per-variant `lowStockThreshold` and `damagedStock`, `Customer.creditLimit`
+ `creditDueDays`, `Invoice.dueDate`, `CustomerDuePayment.createdBy*`, new
tables `StockMovement`, `StockCountSession`, `StockCountLine`,
`CustomerCreditAdjustment`, `HeldCart`.

| Item | Status | Notes |
|---|---|---|
| INV-001 variant stock | ALREADY DONE (verified) | Size/color/custom variants, per-variant stock/price/barcode, POS must pick variant, oversell per variant refused (`variants.test.js`). |
| INV-002 stock movement history | FIXED NOW | `StockMovement` records previous/new (product + variant), delta, reason, reference (invoice/return/PO/count/order), user, time. Recorded for sale, exchange return, standalone return, cancel, purchase receive, order hand-over, external API, opening, manual/bulk/variant edits, damage, count. UI: Inventory → Stock history tab with type filter. `GET /products/movements` (inventory perm). Not recorded: CSV/bulk-entry imports (opening stock there predates history) — follow-up. |
| INV-003 low-stock thresholds + alerts | FIXED NOW | Shop default existed; added per-product and per-variant overrides (`PUT /products/:id/low-stock-threshold`), `/products/low-stock` now returns per-row thresholds incl. variant rows, dashboard KPI/list now threshold-aware, Inventory → Low stock tab + row highlight. |
| INV-004 physical stock counting | FIXED NOW | Count sessions snapshot expected stock per product/variant, counted entry, discrepancy shown live, admin-only complete applies discrepancy relative to current stock (sales during count not undone) with `COUNT_ADJUST` movements; uncounted lines untouched; cancel supported. UI: Inventory → Stock count tab. |
| INV-005 damaged/unsellable | FIXED NOW | Mark damaged (stock-adjust dialog, qty + reason, per variant), restore, admin write-off; damaged held outside sellable stock, value-at-cost list. `POST /products/:id/damage`, `GET /products/damaged`. |
| INV-006 labels | ALREADY DONE (verified) | Codes Center QR/barcode labels, print jobs/templates, per-variant labels. |
| CREDIT-001 credit limits | FIXED NOW | `Customer.creditLimit` (null = unlimited, 0 = no credit), enforced server-side in checkout for POS + API (409 `CREDIT_LIMIT_EXCEEDED`, admins bound too), editable in customer edit modal, shown in udharo/report. Paying down while over limit still allowed. |
| CREDIT-002 partial repayment | ALREADY DONE (verified) | Udharo book + settle/udharo-payment, capped at balance, audit rows; now also records who took the payment. |
| CREDIT-003 customer ledger | FIXED NOW | `GET /customers/:id/ledger`: credit purchases, repayments, refunds, due adjustments, manual adjustments, chronological with running due balance; `reconciles` flag exposes legacy drift instead of hiding it. UI in Udharo → Credit report. |
| CREDIT-004 due dates + overdue | FIXED NOW | `Invoice.dueDate` set at credit sale (explicit `dueDate`, else customer `creditDueDays`, else 30d); `GET /customers/overdue` FIFO-allocated, most overdue first; UI table. |
| CREDIT-005 credit reporting | FIXED NOW | `GET /customers/credit-report` (reports perm): outstanding, overdue, over-limit, credit given/repaid/adjustments, per-customer limit/available/next-due. Admin manual adjustment `POST /customers/:id/credit-adjustment`. UI: Udharo → Credit report panel. |
| SALES-001 hold/resume multiple carts | FIXED NOW (backend + panel; POS mount pending integrator) | Named holds, per-cashier ownership (admin sees all), 24h default expiry (max 7d), max 50/user, resume is an atomic claim + live re-price/stock re-check, discard. `lib/heldCarts.ts` + `components/HeldCartsPanel.tsx` ready; POS page was out of scope for this area, so integrator mounts the panel + a Hold button calling `holdCart()`. |
| SALES-002 receipts | ALREADY DONE (verified) | Thermal/ESC-POS, PDF receipt + A4 invoice, reprint/share actions. |
| SALES-003 return by invoice | ALREADY DONE (verified) | ReturnPanel lookup by invoice number, per-line remaining qty, exchange validity + admin override. |
| SALES-004 authorized cancellation | ALREADY DONE (verified) | Admin + password + reason, number never reused, stock/balances reversed; now also writes `CANCEL` stock movements. |
| SALES-005 advanced sales filters | FIXED NOW | `GET /invoices` combinable invoice/customer/cashier/product/payment/status/date-range/dueOnly/min-max total + `withTotals`; Sales page filter panel + summary. Plain-array reply preserved for existing clients. |
| FEATURE-003 reorder suggestions | FIXED NOW (enhanced) | Classic reorder-point grouping already existed (Purchasing). Added velocity-aware `GET /products/reorder-suggestions` (sold/window, days of cover, suggested qty, est. cost) + Inventory → Reorder tab. |
| FEATURE-005 bundles/combo | ROADMAP | Not built: selling a bundle must expand into component lines inside checkout (variant/serial/tax/discount/stock per component, bundle price allocation across lines for returns/margin). Checkout was owned by another area this round; bolting it on from inventory would risk billing correctness. Design: `ProductBundle` + `BundleItem(productId, variantId?, quantity)`, bundle has own barcode/NFS code + combo price; checkout expands to component `InvoiceItem`s with `bundleId` snapshot and prorates combo price by component selling price; stock/movements per component; return of one component refunds its prorated share. Needs POS bundle picker + checkout change + tests. |

## Tests
- Backend new: `test/inventory-credit-sales.test.js` — 2/2 pass (pure helpers + full API flow).
- Backend regression: variants/stock/stock-update/exchange 8/8; pos-checkout/phase-ab/nepal-payments 7/7.
- Frontend: full suite 268/268 (incl. 4 new in `test/inventory-credit-sales.test.ts`); `tsc --noEmit` clean; eslint clean on touched files.
- NOT TESTED: real device/printer, POS mount of HeldCartsPanel (integrator), visual check of new panels.

## i18n keys needed (integrator adds to en/ne/es; UI uses tx() English fallback until then)
credit.* (28), customers.creditLimit, customers.creditDueDays, heldCarts.* (7),
inventoryOps.* (52), sales.filter* + sales.filters (14). Full list in the
area-3 handoff report; keys are discoverable via `grep -rhoE 'tx\(t, "[^"]+"'`
on the touched components/pages.
