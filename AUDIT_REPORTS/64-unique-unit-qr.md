# 64 — Unique QR per piece + sold item auto-remove (2026-12-29)

Nischal: "of every product it need to have the unique qr in the code section
and remove the sale item automatically"

## What was built

- **UnitCode model** (additive migration `20270107000000_unit_qr`): one row
  per physical piece, code `<product NFS>-<sequence>` e.g. `NFS-001-0007`,
  linked product + variant + last invoice line. Statuses
  AVAILABLE / SOLD / RETURNED / DAMAGED. Sequence per product, never reused.
- **Codes > Unit QR tab** (admin-only, like the rest of Codes): status
  totals, search/filter/paginate list with QR preview, select available
  units and print one label per piece (existing print-job/PDF/queue,
  QR payload = unit code), mismatch list.
- **Existing stock backfill**: "Check existing stock" preview counts
  missing unit QRs per product/variant (writes nothing), then
  "Generate missing unit QR" creates them. Fractional stock (kg/litre)
  gets codes for whole pieces only; the fraction is reported.
- **Auto-generate on new stock**: product create, variant add/stock-up,
  manual stock increase, bulk edit increase, bulk entry, CSV import,
  purchase-order receive, stock-count increase — added whole pieces get
  fresh unit QRs in the same transaction.
- **POS scan**: unit QR pins exact product + variant + piece, reserved in
  the cart (chip on the cart line, × removes that piece and releases it,
  quantity drop releases extras, draft/held cart keep the codes).
  Same unit twice in cart = plain blocked message. Sold unit scan =
  "already sold" (409), damaged = blocked. Mobile scanner same rules.
- **Checkout removes sold item automatically**: scanned units become SOLD
  in the checkout transaction (conditional update, no double-sell);
  quantity sold without a scanned label claims the oldest available
  units FIFO, so the available pool always drops by the sold quantity.
  Fewer labels than stock = sale still completes (product-level NFS /
  barcode fallback), mismatch shows in reconciliation.
- **Returns/exchange**: named unit codes come back, otherwise oldest sold
  units of that bill line; condition GOOD → RETURNED (scannable again),
  DAMAGED → held aside. Invoice cancel releases its units to RETURNED.
  Damage mark/restore moves units to DAMAGED / back to RETURNED.
- **Reconciliation**: sellable unit count vs stock pieces per
  product/variant, missing/excess totals in the Unit QR tab and
  `GET /api/codes/units/reconcile`.
- **Permissions/audit**: Codes unit endpoints admin-only (cashier 403,
  verified); POS scan works for cashier. Generate/backfill/print/status
  audited + CodeHistory rows. Manual status change cannot set SOLD and
  cannot touch a sold unit.
- i18n +26 keys en/ne/es (Spanish English text for now), parity 2544.

## Recheck

- Backend new `unit-qr.test.js` 2/2: auto-generate 3, scan pin, duplicate
  blocked, sell removes from Available, sold scan/resale 409, FIFO claim,
  return → RETURNED + rescan, variant units + scan pin, bulk entry 5,
  backfill preview 0 missing, damage + reconcile, print batch payloads,
  cashier 403 on Codes + scan OK.
- Frontend new `unit-qr.test.ts` 3/3; full frontend 312/312; tsc clean;
  production build passes.
- Backend full suite: 1 failure, the pre-existing VM fake-IP
  `desktop.process` test (198.19.0.2 reachable in this VM); all other
  backend tests pass, including fresh-DB migrations with the new table.

## NOT TESTED

- Shop-device visual (Unit QR tab, cart chips), real label print + scan
  of a printed unit QR, real mobile-scanner phone scan of unit QR.
- Owner step after update: Codes > Unit QR > Check existing stock >
  Generate missing unit QR, print labels, stick one per piece.
