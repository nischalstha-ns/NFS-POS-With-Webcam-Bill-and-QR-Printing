# 46 — POS / inventory fixes from owner's photo (2026-12-27)

Owner words: "In the add product section while adding photo it needs to
take the photo or select form the file and fix the stock quantity section
that it is being upon arrow is being 0.001-0.002 it needs to be 1 -2 and
make the support name name and POS page is being showing empty and remove
the step wise section".

## 1. Product photo: Take photo OR Select from file
- Root cause: one button, file input had `capture="environment"` which
  forced camera on phones and gave no explicit choice.
- `ProductImageField` now has two buttons: **Take photo** (getUserMedia
  live preview, Capture, Cancel; retake when a photo exists) and
  **Select from file** (plain file picker, capture attr removed).
  Camera unavailable/denied/insecure origin → toast "Camera not
  available or permission denied. Select a file instead." Both paths go
  through the same `compressImage` validation/resize (800px JPEG).
  Camera stream stopped on capture/cancel/unmount. Preview + Remove kept.

## 2. Stock quantity arrows 0.001 → 1
- Root cause: quantity inputs carried `step="0.001"` (for fractional/
  weight goods), so spinner arrows moved 0.001, 0.002…
- All quantity/stock inputs now `step={1}` + `inputMode="numeric"`:
  ProductModal stock + reorder point, VariantEditor variant stock,
  StockAdjustModal, POS cart quantity, Purchasing qty + qty received,
  Branches transfer qty (min 0.001 → 0). Keyboard +/- in cart
  (`qtyStep`) also always 1, fractional products included. Typed
  decimals (e.g. 0.5 kg) still accepted; money inputs keep 0.01.

## 3. "make the support name name" → Supplier name
- Interpretation: no "support name" exists anywhere in the app; in Add
  Product the matching field is Supplier. Field already existed with
  keyboard combobox, recent/old suppliers on top (MRU) and last-chosen
  autofill. Label changed "Supplier" → **"Supplier name"** (es/ne too)
  so it reads as a name field. Creating a brand-new supplier still
  happens in Purchasing; the combobox selects existing names.

## 4. POS page showing empty / squeezed (photo)
- Root causes: header button row was `shrink-0` while the title block
  had no min-width, so at laptop width buttons crushed the title/
  subtitle into a narrow wrapped column; checkout sidebar default
  384px + left nav 232px left the center cramped and the sidebar
  partly off-photo; empty-cart block had py-12 dead space.
- Fixes: header wraps (`flex-wrap`), title `min-w-[220px] flex-1`,
  buttons wrap below instead of squeezing; sidebar width capped at
  `min(var(--pos-sidebar-width), 34vw)` on desktop so three columns fit
  1280–1440px without clipping (drag still 300–560px stored pref);
  sidebar `lg:relative` so the resize handle anchors to it; empty state
  py-12 → py-6; subtitle shortened. Sidebar still expanded by default.

## 5. Step-wise section removed
- Visible step indicator (1 Products → 2 Cart → 3 Payment → 4 Confirm)
  removed from POS main screen and Payment/Confirm overlays; subtitle
  step text removed. `CheckoutSteps.tsx` stubbed (push tool cannot
  delete files).
- Interpretation noted: only the display section was removed — the
  Enter step flow itself (Products→Cart→Payment→Confirm, Backspace
  back) is unchanged, as he asked for that flow himself on 2026-12-27.

## Tests
- Frontend **175/175** (was 170; +5 new `test/audit46-fixes.test.ts`:
  qty step whole units + no 0.001 anywhere, photo camera/file options
  + fallback, step indicator absent + flow kept, supplier name label +
  MRU, header/sidebar layout guards). One existing qtyStep expectation
  updated (fractional 0.1 → 1, intentional behaviour change).
- `tsc --noEmit` clean; production build passes; i18n parity
  **1862/1862/1862** en/es/ne (+6 keys). Backend untouched.

## NOT TESTED
- Real camera capture on shop laptop/phone (getUserMedia needs
  localhost/HTTPS + permission) — owner device.
- Real-browser visual at his exact laptop resolution.
