# 31 — Smart POS Checkout: Backend cluster

Date: 2026-12-25 · Scope: POS-supporting backend only, per frozen contracts
in `30-pos-audit.md`. No push. Existing checkout semantics (returns, credit,
due, loyalty, serials, FX, terminal, VERI*FACTU) preserved; migration is
additive only.

## Requirements implemented

1. **Idempotency** — `Invoice.checkoutKey String? @unique`. `POST /invoices`
   accepts `checkoutKey` (trimmed string, 8–120 chars). A retry with the same
   key returns the original invoice (`deduplicated: true` internally) before
   card-terminal verification, so a retry never re-verifies/re-charges or
   deducts stock twice. A P2002 race on the key is answered with the winning
   invoice, same pattern as `externalRef`.
2. **Split tender** — `payments: [{method: CASH|UPI|CARD, amount >= 0}]`
   (max 3 rows; repeated methods summed, zero rows dropped). Non-cash
   allocations may not exceed payable + due-paid intent (400
   `Non-cash payment cannot exceed the amount to collect`); change comes
   only from cash over-tender; shortfall becomes due exactly as today.
   A true split (>1 method) on a refund bill is rejected 400
   `split payment not available on refund bills`. `Invoice.paymentMethod`
   stores the single method, or `SPLIT`. New `InvoicePayment` rows record
   per-method applied amounts (cash net of change); ordinary single-method
   sales record one row for `amountPaid + previousDuePaid` (skipped when 0).
   Invoice responses now include `payments[]`.
3. **Per-item manual discount** — checkout items accept
   `discountType: 'percent'|'amount'|null` + `discountValue`. Order:
   standing product discount → item discount (percent of line base / amount
   capped at line base) → cart discount prorated over the post-item-discount
   subtotal → loyalty. `computeSale` also returns `itemDiscountAmount` and
   `cartDiscountAmount`; `discountAmount` = item + cart, so the existing
   permission + per-cashier cap check covers item discounts unchanged.
   No item discounts ⇒ byte-identical math to before.
4. **Ranked POS search** — `GET /products/pos-search?q=&limit=` (limit
   default 10, clamped 1–50) → `{ results: [{...product, matchKind,
   variantId?}] }`. Rank: exact barcode > exact SKU > exact NFS > exact
   product ID (numeric q) > exact name > name prefix > partial/multi-word
   (all tokens in name/SKU/barcode/NFS) > category/variant attribute
   (all tokens matched with category/variant help) > typo-tolerant
   (Levenshtein ≤2 on name tokens, only when no exact hit and fewer than
   `limit` results). `matchKind` ∈ `barcode|sku|nfs|id|name|name-prefix|
   partial|attribute|typo|frequent|recent`. `variantId` is set when exactly
   one variant matches (incl. exact variant barcode). Candidate fetching is
   bounded: exact unique lookups first, contains queries `take: 300`, typo
   candidates via name-fragment contains `take: 300`; the whole table is
   never loaded. Empty q → frequent (invoice-item quantity groupBy) then
   recent (latest invoice lines, distinct products) suggestions.
   NFS code is stripped for non-admins via the existing `withNfs` serializer;
   searching by NFS still resolves for them.
5. **Scan resolution** — `GET /products/scan/:code` keeps its order
   (barcode > SKU > variant barcode), then resolves NFS code
   (case-insensitive) and QR payloads: JSON `{"nfs":"NFS-001"}` /
   `{"productId":123}`, URLs with `?nfs=` / `?productId=`, an NFS token
   anywhere in the payload, `product:123` refs (parser in
   `lib/posSearch.js`, input capped 512 chars; scan route limit raised
   64 → 512 for QR payloads). Response shape unchanged.

## Files changed

- `backend/prisma/schema.prisma` — `Invoice.checkoutKey`, `Invoice.payments`,
  new `InvoicePayment` model (FK cascade, `@@index([invoiceId])`).
- `backend/prisma/migrations/20261227000000_pos_checkout/migration.sql` —
  additive: nullable column + table + unique/index. Prisma client
  regenerated (`prisma validate` + `generate` clean).
- `backend/src/lib/pricing.js` — per-line manual discount (also accepts
  `itemDiscountType/Value` aliases on lines for the frontend mirror).
- `backend/src/lib/settlement.js` — `allocateTender` split mode +
  `normalizePayments`; base result shape unchanged when no `payments`.
- `backend/src/lib/checkout.js` — schema additions, checkoutKey dedup
  (pre-terminal + P2002 race), split settlement, `SPLIT` paymentMethod,
  InvoicePayment rows, item discounts threaded into pricing. With split
  tender + terminal, the verified terminal amount must cover the CARD
  allocation (not the whole payable); without split, unchanged.
- `backend/src/lib/posSearch.js` (new) — pure ranking/classification,
  Levenshtein, QR payload parser.
- `backend/src/routes/products.js` — `GET /pos-search` (before `/:id`-style
  routes), scan NFS/QR resolution.
- `backend/test/pos-checkout.test.js` (new) — unit + API tests.
- `backend/test/pos-search-perf.js` (new, not a test) — perf harness.

`paymentMethod` usages checked: analytics/shift reports group by the string
(`SPLIT` becomes its own bucket, no crash), receipts/PDF/ESC-POS print it
verbatim, cash-drawer kick still fires only for pure `CASH`, CSV export
passes it through. Frontend type update is the frontend cluster's job.

## Tests

- New `test/pos-checkout.test.js`: **4/4 pass** — pricing item/cart order +
  backward compat; settlement split exact/change/cap/shortfall/refund-reject;
  posSearch ranking order, variant pin, typo, QR parsing; API end-to-end:
  idempotent checkoutKey (same invoice id, stock once, one invoice, short
  key 400), split exact + cash over-tender change + dedupe + non-cash
  overpay 400 + shortfall due + split-on-refund 400, item-discount totals,
  cashier cap including item discounts (item-only and item+cart over cap
  403, at cap 201), pos-search ranking/NFS-strip for cashier/empty-q
  suggestions, scan barcode/variant/NFS-lowercase/JSON-QR/URL-QR/productId.
- Backend full suite: **126/127 pass**. The 1 failure is the pre-existing
  VM fake-IP loopback test (`desktop.process.test.js`: reachable on
  198.19.0.2), environmental and unrelated. Fresh-DB `migrate deploy`
  (incl. the new migration) is exercised by every API test server boot.

## Perf (this VM, real HTTP, 20 runs after warmup, median ms)

Seeded 100 / 1,000 / 10,000 products (direct SQLite inserts into the test
server DB) + one sales invoice for suggestions. `node test/pos-search-perf.js`:

| products | exact barcode | partial name | typo | empty suggestions |
|---:|---:|---:|---:|---:|
| 100 | 6.1 | 5.9 | 6.1 | 5.1 |
| 1,000 | 5.1 | 7.4 | 11.9 | 4.5 |
| 10,000 | 12.9 | 56.7 | 79.8 | 7.3 |

Partial/typo at 10k are contains scans over name/category/SKU/barcode/NFS +
variant attributes (bounded `take: 300` results, but SQLite still scans);
well under POS-interactive thresholds. VM timing noise is significant
(p95 spikes); medians above are from the second of two runs, first run was
similar (10k partial 65.5ms, typo 43.1ms).

## Decisions / deviations from audit contract

- Empty/zero-only `payments` array falls back to ordinary
  `paymentMethod`/`amountPaid` (an explicit zero split is expressible as
  cash 0). Documented for the frontend cluster: send `payments` only for
  real allocations.
- Split rejection on refund bills applies to >1 method; a single allocation
  keeps the old gross-refund pooling semantics. In that edge, applied
  payment rows may sum to less than `amountPaid + previousDuePaid` (the
  refund-funded part is not attributed to a method).
- Typo candidates are fetched by name fragments (first/last 2 chars of each
  token, `take: 300`) to stay bounded — a typo destroying both fragments of
  every token in a >300-match catalog can miss. Exact/partial tiers are
  unaffected.
- Shift cash totals count pure-`CASH` invoices only, so the cash portion of
  a `SPLIT` bill is not in shift `cashSales` (it is in `InvoicePayment`
  rows). Left unchanged to keep other modules' behaviour; flagging for a
  possible follow-up.

## Remaining / NOT TESTED

- Frontend cluster (32): checkout machine, search UI, review screen, split
  UI, `paymentMethod: 'SPLIT'` type, quote/settle mirrors.
- NOT TESTED: real card-terminal split charge (no terminal in VM; logic
  unit/API-covered only up to the amount check), FX-currency split tender
  combination (existing FX formula kept), 2GB shop hardware, upgrade of a
  production DB with existing data (migration is additive; fresh deploy
  tested, populated upgrade NOT TESTED).
