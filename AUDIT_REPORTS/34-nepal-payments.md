# 34 — Nepal Payments: eSewa / FonePay / QR (admin-configured)

**Date:** 2026-12-25 · **Status:** PASSED (hardware/app scan NOT TESTED)
**Request:** "Make it for Nepal make the option of esewa, fonepay and qr need to set in the settings option by the admin"

## Design

- **No gateway API.** eSewa/FonePay/bank QR are merchant-QR payments: the
  customer scans the shop's QR from their own app and pays; the **cashier
  confirms receipt manually** before finalizing (same honesty rule as UPI).
  The UI says so explicitly; nothing is auto-confirmed or faked.
- **Config storage:** additive columns on the single `ShopSettings` row,
  prefixed per method (`esewaEnabled/Label/AccountId/MerchantName/QrFile/
  Instructions`, same for `fonepay*`, `qr*`). Migration
  `20261228000000_nepal_payments` — additive only, all default
  disabled/empty; existing shops see no change until the admin enables.
- **QR image:** file under `data/payment-qr/`, DB holds the content-hash
  name only (same pattern as signatures/product images). PNG/JPEG/WebP
  magic-byte check, 800 KB cap, caller never chooses the path.
- **Methods recorded distinctly:** `ESEWA` / `FONEPAY` / `QR` in
  `Invoice.paymentMethod` and `InvoicePayment.method` (string columns, no
  enum migration needed). Split allocations support them; settlement treats
  them as non-cash (cannot exceed collect total, change only from cash).
- **Guard:** checkout rejects a Nepal method the admin has not enabled
  (400, named), single or split — a stale client cannot book sales through
  an unconfigured method.
- **Shift/report behaviour unchanged:** `byMethod` totals and analytics
  payment mix include the new methods automatically (groupBy); shift
  `cashSales` still counts CASH only — the open split-cash decision was
  not touched.

## Admin setup (Settings > Payments)

1. Open **Settings → Payments → Nepal payments (eSewa / FonePay / QR)**.
2. Toggle **Enable eSewa** (and/or FonePay, QR Payment).
3. Fill display name (optional), **account ID / phone**, merchant name,
   optional customer instructions.
4. **Upload QR** — the merchant QR image from the eSewa/FonePay/bank app
   (PNG/JPEG/WebP, max 800 KB). Password confirmation required, admin only.
5. **Save Nepal payments** (password confirmation).
6. Warnings show in Settings if a method is enabled with no QR image
   (checkout falls back to account-ID text) or with neither QR nor account.

## POS behaviour

- Enabled methods appear as payment buttons next to Cash/UPI/Card/Split;
  disabled methods are hidden. Review-screen shortcuts: **F5 eSewa,
  F6 FonePay, F7 QR** (F2/F3/F4 unchanged; disabled method key = no-op).
- Selecting a Nepal method shows the merchant QR + amount + account ID +
  merchant name + instructions in the payment card and large in the
  full-screen payment review. Enter/Backspace state machine unchanged.
- Split mode: Nepal methods are allocation rows; each allocated Nepal
  method shows its QR panel for its allocated amount (POS card + review).
- Cart draft persists Nepal method/allocations across refresh.
- Invoice/receipt/PDF/ESC-POS print friendly labels (`eSewa`, `FonePay`,
  `QR Payment`); Sales list/detail and analytics label via i18n.
- Refund method enum extended with the three methods.
- Orders collect, External API and MCP payment methods intentionally
  unchanged (scope: POS + Settings).

## Security / permissions

- Write: admin + password confirmation (existing settings pattern) for both
  config save and QR upload/remove. Cashier: read-only (settings read +
  QR image read for checkout display). Anonymous: Nepal config stripped
  from public settings view; QR image endpoint requires auth (401 anon).
- QR/account IDs are public merchant identifiers, not secrets; no
  credentials stored. Upload validated by magic bytes + size cap;
  content-hash names make path traversal impossible.

## i18n

+25 keys en/es/ne, parity **1768/1768/1768** (`payment.esewa/fonepay/qr`,
`settings.nepal.*` ×19, `pos.nepal*` ×3). NPR already supported
(`Rs.` symbol); existing money formatting reused.

## Tests (2026-12-25, this VM)

- Backend new `test/nepal-payments.test.js` **2/2**: unit config/guard/
  labels; API — disabled-by-default, disabled sale 400, cashier PUT/QR
  upload 403, admin enable + partial-PUT preservation, QR upload valid/
  invalid/unknown-method, cashier read + QR image 200, anon stripped +
  401, eSewa sale distinct + payment row, split cash+eSewa change/rows,
  split-disabled 400 nothing billed, non-cash overpay 400, analytics mix
  includes ESEWA, QR removal.
- Backend full regression **128/129** (1 pre-existing VM fake-IP loopback
  failure, environmental — same as before this change).
- Frontend **91/91** (86 + 5 new `test/nepal-payments.test.ts`:
  availability logic, enum labels, settle single/split/overpay, cart
  draft round-trip). `tsc` clean, production build passes, ESLint clean
  on new/touched files (pre-existing pos/page.tsx lint items untouched).

## NOT TESTED

- Real eSewa/FonePay/bank app scanning the uploaded QR (owner device).
- Visual layout of Settings card / POS QR panel / review QR (no browser
  in VM); es/ne native review.
- Populated production DB migration upgrade (additive columns; fresh-DB
  migrate deploy exercised by every backend API test).

## Files changed

Backend: `backend/prisma/schema.prisma`,
`backend/prisma/migrations/20261228000000_nepal_payments/migration.sql` (new),
`backend/src/lib/nepalPayments.js` (new), `backend/src/lib/paymentQr.js` (new),
`backend/src/routes/settings.js`, `backend/src/lib/checkout.js`,
`backend/src/routes/returns.js`, `backend/src/lib/receipt.js`,
`backend/src/lib/pdf.js`, `backend/src/lib/pdfInvoice.js`,
`backend/src/lib/escposReceipt.js`, `backend/test/nepal-payments.test.js` (new)

Frontend: `frontend/lib/nepalPayments.ts` (new),
`frontend/components/pos/NepalQrPanel.tsx` (new),
`frontend/app/(app)/settings/PaymentsTab.tsx`,
`frontend/app/(app)/pos/page.tsx`, `frontend/components/pos/PaymentReview.tsx`,
`frontend/lib/types.ts`, `frontend/lib/enumLabels.ts`,
`frontend/lib/settle.ts`, `frontend/lib/cartDraft.ts`,
`frontend/lib/locales/{en,es,ne}.ts`,
`frontend/test/nepal-payments.test.ts` (new)

Reports: `AUDIT_REPORTS/34-nepal-payments.md`, `AUDIT_REPORTS/00-CHECKLIST.md`
