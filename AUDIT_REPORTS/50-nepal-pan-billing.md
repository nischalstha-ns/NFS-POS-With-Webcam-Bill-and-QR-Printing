# 50 — Nepal PAN billing + bigger Codes QR (2026-12-29)

Two owner asks, one job:
1. "Make the pan number system in the settings and the billing system with
   nepal approved billing format"
2. "In the qr printing section the qr is being small make it litter visible
   and better"

## IRD research + honest caveat (read first)

Nepal VAT Rules 2053 Rule 17 / Schedule 5 prescribes the Tax Invoice
(कर बीजक) fields: title, sequential bill number with no gaps, transaction +
issue dates (BS, AD alongside), seller name/address/PAN (the VAT number is
the same 9-digit PAN), buyer name/address/PAN for a business buyer, payment
method, per item SN / HS code (first 4 digits for imported goods, added
2081) / description / qty / unit / rate / amount, discount before VAT,
taxable value, VAT rate + amount shown separately (13%), total, amount in
words, seller signature.
Sources: https://vishalkoirala.com/blog/vat-bill-format-nepal/ ·
https://irdbilling.com/guides/vat-bill-format-nepal/ ·
https://account.blackrocknepal.com/nepal-tax/tax-invoice

- PAN-only business: plain bill/invoice with seller name/address/PAN,
  sequential number, date, buyer, items, total — **no VAT**, never titled
  "Tax Invoice"; charging VAT is not allowed.
- Abbreviated tax invoice: VAT retailer with tax-officer permission, retail
  ≤ Rs 10,000 taxable, buyer gets no input credit, buyer may ask for the
  full invoice.
- Bill numbers: one unbroken sequence per fiscal year (1 Shrawan–end
  Ashadh), never skip/reuse/delete; a cancelled bill keeps its number marked
  cancelled; FY in the number, e.g. `2083/84-0142`. Electronic Billing
  Procedure 2082: dynamic QR, numbers from 1 each FY+outlet, one original
  print, reprints marked Copy of Original, issuing user name+time,
  cancellation with reason, no deletion.
- IRD e-billing/CBMS: turnover above Rs 20 crore/yr must e-bill + CBMS (IRD
  notice 4 Baishakh 2083; budget announced >10cr); **any** software billing
  needs IRD-listed software + tax-office permission (VAT Act 14A).
  Sources: https://nexusadvisory.com.np/ird-approved-billing-software-nepal/ ·
  https://ninetechsystem.com/blog/ird-e-billing-cbms-nepal

**Caveat, stated in the Settings UI too:** this format follows the
IRD-prescribed fields, but NFS-POS is **NOT IRD-approved/listed** and
**CBMS is not connected**. The owner must obtain IRD listing / tax-office
permission for computerized billing. No IRD approval is claimed anywhere.

## Settings — Nepal Billing / PAN tab

New always-visible Settings tab **"Nepal Billing / PAN"** (after Tax &
Loyalty; the PAN field was removed from Tax & Loyalty so there is one home
for it). Save goes through the existing `useSaver` admin + password-confirm
flow; backend `PUT /settings` enforces admin + password.

Fields:
- **PAN number** — exactly 9 digits, digits-only input, live valid/invalid
  hint (the old Indian 10-char PAN regex in `frontend/lib/masters.ts` is
  replaced for Nepal context; GSTIN validation untouched, Indian PAN kept
  as a separate helper).
- **VAT registered** toggle — ON: TAX INVOICE (कर बीजक) with 13% VAT
  breakup, "VAT number (= PAN)" shown. OFF with a 9-digit PAN: PAN bill
  (बीजक), no VAT charged.
- Shop name/address/phone shown read-only from Company settings (single
  source, no duplicated storage).
- **Bill prefix** (optional, e.g. `NFS` → `NFS-2083/84-0001`).
- **Starting bill number** — next-number floor for the current FY; only
  moves the sequence forward, never backwards/reused.
- Current fiscal year + today's BS date + next-bill preview, auto-derived.
- **Show BS date** toggle (default on).
- Honest IRD note (above) in en/es/ne.

Server normalization (`backend/src/routes/settings.js`): VAT-registered
requires a 9-digit PAN, sets `gstEnabled=true` and `defaultTaxRate=13` if
no positive rate; saving PAN-only turns `gstEnabled` off (PAN business must
not charge VAT) unless the payload explicitly sets it. Legacy Indian PAN
still accepted by the API so GST shops are not locked out; only a 9-digit
PAN activates Nepal mode. Invoice layout enum gains **A5** (Settings >
Invoice & signature).

## Billing behaviour

Modes: `vat` (VAT-registered), `pan` (9-digit PAN, not VAT), `legacy`
(everything else — GST/Spain/plain shops untouched, old `INV-YYYY-00001`
numbers never renumbered).

- **Sequential numbers per FY** in Nepal mode: `{prefix-}{FY}-{seq:0000}`
  from a `BillCounter` row incremented atomically inside the checkout
  transaction (gapless under concurrency, verified with parallel
  checkouts). FY rollover (1 Shrawan) resets to 1. Starting number is a
  floor for its FY only.
- **VAT money logic preserved:** prices stay tax-inclusive MRP; 13% VAT is
  backed out (product `taxRate` > 0 wins, else 13%). Taxable = total − VAT
  portion. Rs 11,300 → taxable Rs 10,000 + VAT Rs 1,300 (tested).
  Limitation: a VAT-exempt product cannot be expressed via `taxRate=0`
  (0 falls back to 13% in VAT mode); positive custom rates are kept.
- **Buyer snapshot** on the invoice: name (existing), `customerAddress`,
  `customerPan`, plus `sellerPan` + `isVatInvoice` snapshots so reprints
  stay correct after settings change. Item lines snapshot `hsCode` from
  the product's existing HSN/HS field (label now "HSN / HS code").
- **Buyer rule:** VAT sale ≥ Rs 10,000 requires buyer name + address +
  9-digit PAN (full tax invoice); below that, a buyer PAN once entered
  requires name + address. Enforced in POS UI and server (400 with clear
  message). Buyer PAN/address autofill from the customer record; customer
  record gains `panNumber` (+ address in the Customers form).
- **Cancel:** `POST /api/invoices/:id/cancel`, admin + password + reason
  (3–300 chars). One transaction: stock/variant restock, serials
  SOLD→RETURNED, customer loyalty/balances/visits reversed, status
  CANCELLED with reason/by/at. Number kept, never reused; bill stays in
  Sales with a CANCELLED badge; excluded from summary/analytics/reports/
  shift/day totals; CSV export keeps it with Status/Buyer PAN/Fiscal Year
  columns; returns against a cancelled bill are rejected (409). Guards:
  already-cancelled 409, returns/credit/due/VERI*FACTU bills 409, cashier
  403.
- **Copy marking:** first print after POS sale = original; Sales reprints
  (HTML/PDF/USB/A4 download) are marked **COPY OF ORIGINAL**.
- **Sales:** bill number prominent, search by bill no / customer / phone /
  buyer PAN, cancelled badge in list + drawer, buyer address/PAN and
  cancel reason in drawer, admin Cancel button, return form hidden for
  cancelled bills, VAT-aware tax label.

## Bill format (all renderers)

HTML 80mm receipt, thermal PDF, A4/A5 invoice PDF, ESC/POS USB text —
shared `billView` so formats cannot drift:
header shop name/address/phone + `VAT No.:`/`PAN No.:`, title
**TAX INVOICE / कर बीजक** (VAT) or **INVOICE / बीजक** (PAN), CANCELLED /
COPY OF ORIGINAL banners, Bill No, Date BS + AD + time, buyer
name/phone/address/PAN, payment method, issued-by cashier, items with SN,
variant, HS code, qty/unit, rate, amount; subtotal, discount, **Taxable
Amount + VAT 13%** (VAT mode only), grand total, paid/change/due, amount
in words English + Nepali, exchange-validity note, signature line +
signatory (signature image on A4/A5).

Devanagari: HTML prints real Devanagari. pdfkit core Helvetica and the
ASCII ESC/POS path cannot, and no Devanagari font is bundled (a system
font would not exist in Docker), so PDF/ESC use transliteration
(`TAX INVOICE / Kar Bijak`, `Aksharma: Rupaiya…`). Stated honestly, not
hidden.

## BS date + amount-in-words proof

BS table BS 2000–2100, anchor 2000-01-01 BS = 1943-04-14 AD. Rows
2078–2083 verified against published calendars; 2084+ are projections
(official patro not yet published; datasets disagree); pre-2078 follows
the standard pattern — individual historical months may differ by a day
from old printed patro. Frontend table is identical to backend.

Verified conversions (unit-tested both sides):
- 2026-12-29 AD = **2083-09-14 BS**, FY **2083/84**
- 2024-04-13 = 2081-01-01 · 2025-04-14 = 2082-01-01 · 2026-04-14 = 2083-01-01
- 2026-12-16 = 2083-09-01 (1 Poush) · 1943-04-14 = 2000-01-01
- 2015-09-20 = 2072-06-03 · 2020-04-13 = 2077-01-01
- Shrawan boundary: 2026-07-16 = 2083-03-32 (FY 2082/83),
  2026-07-17 = 2083-04-01 (FY 2083/84)
- `bsToAd(2083,9,14)` = 2026-12-29

Amount in words (lakh/crore, unit-tested):
0 → "Zero Only" · 999 → "Nine Hundred Ninety Nine Only" ·
1000 → "One Thousand Only" · 100000 → "One Lakh Only" ·
10000000 → "One Crore Only" ·
1234.56 → "One Thousand Two Hundred Thirty Four and Fifty Six Paisa Only" ·
Nepali 1234.56 → "एक हजार दुई सय चौंतीस छपन्न पैसा मात्र" ·
Roman Nepali 100000 → "Ek Lakh Matra"

## Codes QR — bigger and more visible

Root cause: in barcode+QR mode the QR was capped at 38% of inner width
**and** leftover height after name + three reserved text lines — about
**7.8mm** on the default 50×30mm label. Too small.

Fix (PDF labels, preview, browser-print sheet — same formula everywhere):
- QR size presets **Small / Medium / Large (default) / Extra Large** +
  explicit-size slider (mm, 0 = auto/preset), persisted in the layout
  JSON (`qrSizePreset`, `qrSizeMm`) so templates and print jobs carry it.
- Both mode: QR gets a full-height right column; name/barcode/text stack
  left; barcode keeps ≥24mm (≥20mm at XL). QR-only: centered biggest QR
  with compact text lines.
- Quiet zone 2 → **4 modules**, pure black on white, EC level **Q** for
  payloads ≤80 chars else M. NFS-code label page QR also enlarged
  (120px→170px, margin 4, EC Q).
- Print Center shows estimated printed QR mm and warns when the estimated
  module size drops below 0.33mm ("label too small for scannable QR").
  Existing preview zoom kept.

Before/after on default 50×30mm label (inner 46×26mm), barcode+QR mode:
old ≈ **7.8mm** → Small 13.8mm · Medium 18.4mm · **Large 20.5mm
(default)** · Extra Large 24.5mm. Module size at Large ≈ 0.71mm for a
short NFS payload (target ≥0.33mm).

## Schema

Additive migration `20270102000000_nepal_pan_billing`:
ShopSettings `vatRegistered`, `billPrefix`, `billStartNumber`,
`billStartFiscalYear`, `showBsDate`; new `BillCounter`; Customer
`panNumber`; Invoice `customerAddress`, `customerPan`, `sellerPan`,
`isVatInvoice`, `fiscalYear`, `billSeq`, `status`, `cancelledAt`,
`cancelledBy`, `cancelReason`; InvoiceItem `hsCode`.

## Test evidence

- Backend new `test/nepal-billing.test.js`: **8/8 pass** (BS/FY anchors,
  PAN, words, counter floor/rollover, QR sizing, label PDF smoke all
  modes, renderer VAT/PAN/copy/cancelled, full API flow incl. parallel
  gapless sequence, buyer rule, cancel stock/totals, search, copy print).
- Frontend new `test/nepal-billing.test.ts`: **8/8 pass**; full frontend
  suite **225/225**; locale parity en/es/ne = **2173** keys each.
- Backend full suite: **167/168 pass**; the one failure is the known
  pre-existing `desktop.process` VM fake-IP failure
  ("must not be reachable on 198.19.0.2"), unrelated to this change.
- `tsc --noEmit` was clean for this change's scope; the working tree also
  contains unrelated in-progress mobile-scanner files whose
  `mobileScanner.*` locale keys do not exist yet — those are the only
  current tsc errors (41+35+4, all in `app/mobile-scanner/page.tsx`,
  `components/MobileScannerPanel.tsx`,
  `components/pos/MobileScannerListener.tsx`) and they block
  `next build` type-check. Not touched by this job.
- Lint: 13 errors / 4 warnings, all pre-existing in untouched files
  (branches/orders/display/BulkAddPanel/ProductModal/UpdateBanner/
  useEasyMode/posKeyboard + one pre-existing pos effect); none in the new
  Nepal/QR files.

## NOT TESTED

- Real printer (thermal/A4/A5), USB ESC/POS device, phone-camera QR scan
  of printed labels — owner device.
- Real-browser visual check of Nepal Billing tab, POS buyer fields, Sales
  drawer, Codes preview at true scale.
- Migration on the existing shop database (fresh-DB migration is exercised
  by every backend API test).
- IRD listing/permission and CBMS — not done, owner/legal step.
- Official patro for BS 2084+ (projections until published).
- Devanagari glyphs on PDF/ESC-POS (transliteration by design, see above).
