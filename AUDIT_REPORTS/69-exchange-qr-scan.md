# 69 — Easy exchange by QR scan (2026-12-29)

Owner ask: "In the exchange section make the more feature like qr scanning
to easy exchange".

## What was built

One scan in Exchange / Return finds everything — no bill-number hunting:

- **Bill QR on every receipt** (HTML 80mm, thermal PDF, ESC/POS):
  payload `NFS-BILL:<invoiceNumber>`, caption "Exchange: scan this QR /
  साटासाटको लागि यो QR स्क्यान गर्नुहोस्". Skipped on cancelled bills and
  Spanish VERI*FACTU shops (their tax QR stays the only QR).
- **`POST /api/returns/scan`** (auth + `returns` permission, read-only):
  resolves, in order —
  1. bill QR payload (also JSON/URL payloads carrying invoice ref),
  2. unique per-piece unit QR → pins bill + line + exact piece,
     pre-selected qty 1 with its unit code,
  3. typed invoice number (exact, case-insensitive),
  4. product barcode / SKU / NFS code / variant barcode → recent bills
     containing it with returnable qty (candidate picker; single
     candidate opens directly).
  Returns bill, customer, date, price paid per line, returnable qty
  (prior returns + lines already queued in this checkout subtracted),
  and exchange validity (days, age, days left, expired).
- **Plain errors EN/NE with stable codes**: `EXCHANGE_NOT_FOUND`,
  `EXCHANGE_ALREADY_RETURNED` (piece returned/damaged, or fully queued),
  `EXCHANGE_NOT_SOLD` (unit QR never sold), `EXCHANGE_BILL_CANCELLED`.
  Validity expiry is reported, not thrown — bill still shows, banner
  explains, checkout's existing admin override applies.
- **ReturnPanel is scan-first**: scan field (USB scanner types + Enter),
  camera button (device camera modal), phone-scan toggle routing paired
  phone scans to exchange instead of cart (POS page), candidate bill
  picker, validity banner, per-line qty/refund/**condition
  Good/Damaged**, unit codes shown, Enter in qty/refund adds, focus
  returns to scan field for the next piece. Duplicate unit queue blocked.
- **Difference settles on the same bill** (existing checkout engine,
  now fed unitCodes + condition): new item dearer → customer pays extra
  (Cash/Card/eSewa/FonePay/QR/Split/Udharo); cheaper → refund cash or
  dena baki (store credit); even → nothing. Duplicate return lines merge.
  Cart draft persists unitCodes/condition.
- i18n: 16 new `return.*` keys en/ne (Spanish English text), parity 2580.

## Recheck evidence

- Backend new `exchange-scan.test.js` **2/2**: payload parsing, difference
  calc, bill QR scan, unit QR pre-select, drafted subtraction blocks
  duplicate, barcode candidates, not-found, not-sold, full exchange
  (return 1000 + buy 1500, pays 500), already-returned blocked after,
  all-returned bill, receipt QR caption.
- Frontend new `exchange-scan.test.ts` **5/5**; full frontend **327/327**,
  `tsc --noEmit` clean, lint clean, production build passes.
- Backend full suite: see checklist point 80 (only pre-existing VM
  fake-IP `desktop.process` failure expected). One regression found and
  fixed during recheck: bill QR initially printed on Spanish VERI*FACTU
  receipts too — now gated off there (`verifactu.api` green again).
- NOT TESTED: shop-device USB/camera/phone scan feel, printed bill QR
  scan on real printer paper.

## Owner step

Update (`git pull` + restart), print a bill, scan its QR (or the item's
unit QR) in POS > Exchange / Return. For phone scanning, tap
"Phone scan: exchange" in that section first.
