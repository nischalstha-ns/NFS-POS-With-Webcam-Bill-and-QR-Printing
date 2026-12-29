# 55 — Bill PAN missing + footer centering (2026-12-29)

Bill ma PAN dekhena / footer center chaina bhanne report. Not pushed by subagent; parent pushes after recheck.

## Root cause
- `nepalBilling.billingMode()` returned `legacy` when `shop.gstEnabled` was true, even with a valid 9-digit Nepal PAN (PAN set, old GST toggle left on). Every renderer gated the PAN line on `bill.isNepal`, so the PAN silently vanished from HTML, thermal PDF and ESC/POS (only A4/A5 `pdfInvoice` had a legacy PAN fallback). `checkout.js` also snapshotted `sellerPan` only when mode ≠ legacy, so those bills stored no PAN either.
- Footer: HTML/thermal/ESC-POS already centered `receiptFooter`, but A4/A5 put it inside the left-aligned TERMS block. Thermal PDF had a second centering bug: `totalLine()` leaves `doc.x` at the right column, so the Nepal words/exchange/signature block and the footer were squeezed into the right remainder and the footer wrapped off-center.

## Fix
- `billingMode`: valid 9-digit Nepal PAN ⇒ `pan` mode regardless of `gstEnabled`; `vatRegistered` still `vat`; Indian PAN (`AAAAA9999A`) never matches, stays legacy GST; Spanish `vfEnabled` shops return `legacy` first, so VERI*FACTU/NIF bills are untouched even with a 9-digit `panNumber` or old `sellerPan` snapshot.
- All renderers (HTML, thermal PDF, A4/A5 PDF, ESC/POS) print the seller PAN/VAT line whenever configured — `invoice.sellerPan || shop.panNumber` via `billView`, so old bills with `sellerPan: null` fall back to current settings — independent of mode, exactly once. GSTIN prints only on legacy bills (legacy GST shop shows GSTIN + PAN, one line each); Spanish shows NIF only.
- `checkout.js` snapshots `sellerPan` whenever `settings.panNumber` is present, any mode.
- Pricing consequence: PAN-only shop (valid PAN, not VAT, not Spanish) charges no tax in `pricing.js` and frontend `quote.ts` even if `gstEnabled` was left on — a PAN bill must not record VAT/GST. VAT shop still 13% inside MRP; Indian GST unchanged.
- A4/A5 `pdfInvoice`: `receiptFooter` is now its own centered full-width line at the page bottom (signature block sits above it, space reserved, page-break aware); terms text + exchange note stay left in the TERMS block. No footer configured ⇒ no line, nothing invented.
- Thermal PDF: `doc.x` reset to the left margin before the loyalty/VERI*FACTU/Nepal-words/footer blocks, so footer and words are truly full-width/centered.
- PAN not configured: no PAN line and no fake PAN on any bill. Plain warning in Settings > Nepal Billing / PAN ("PAN not set — bills will print without PAN…", shows while the field is empty) and a small one-line POS warning under the subtitle when shop settings load with no PAN (hidden for Spanish vf shops). Locale keys `settings.nepalBilling.panNotSet` + `pos.panNotSet` in en/es/ne.

## Tests / recheck
- New `backend/test/bill-pan-footer.test.js` 6/6: billingMode matrix (gstEnabled trap, VAT, Indian PAN, Spanish vf, snapshot), PAN in HTML + thermal PDF text + A4/A5 PDF text + ESC/POS bytes (incl. old invoice `sellerPan: null` fallback, exactly-once), GSTIN+PAN legacy, NIF-only Spanish, no-PAN ⇒ no PAN anywhere, footer centering asserted by position (HTML CSS class, ESC/POS symmetric padding, thermal/A4/A5 PDF text-run x vs page center, A4 terms left + footer below terms), PAN-only pricing tax = 0. PDF text extracted by inflating pdfkit content streams (hex TJ runs + Tm positions) in the test.
- Full recheck: backend 210/211 (only pre-existing VM fake-IP `desktop.process` failure, 198.19.0.2 reachable), frontend 277/277, `tsc --noEmit` clean, production build passes, i18n parity 2460/2460/2460 en/es/ne (+2 keys).
- NOT TESTED: real printer/USB print, shop-device visual check of POS/Settings warnings.

## Files
Backend: `backend/src/lib/nepalBilling.js`, `backend/src/lib/checkout.js`, `backend/src/lib/pricing.js`, `backend/src/lib/receipt.js`, `backend/src/lib/pdf.js`, `backend/src/lib/pdfInvoice.js`, `backend/src/lib/escposReceipt.js`, `backend/test/bill-pan-footer.test.js` (new)
Frontend: `frontend/lib/quote.ts`, `frontend/lib/types.ts`, `frontend/app/(app)/settings/NepalBillingTab.tsx`, `frontend/app/(app)/pos/page.tsx`, `frontend/lib/locales/{en,es,ne}.ts`
Reports: `AUDIT_REPORTS/55-bill-pan-footer.md`, `AUDIT_REPORTS/00-CHECKLIST.md` (point 68)
