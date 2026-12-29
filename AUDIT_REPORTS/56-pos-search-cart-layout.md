# 56 — POS search in product section, cart on right

Request (Nischal): "Search chai product ma hunu paryo ra card chai right side ma hunu paryo"
(search should be in the product section, cart should be on the right side).

## Change (layout only, no logic change)
- Center workspace: product search/barcode field (with last-scanned line and
  keyboard hint) in its own card directly above the ProductGrid (category
  chips, quick-access tabs, product cards). Suggestions dropdown stays
  anchored to that field; search auto-focus and Enter-add unchanged.
- Right checkout sidebar: cart section first (heading, clear-draft, empty
  state, cart lines with qty/discount/remove, keyboard rows), then
  Customer / Exchange / Discount / Payment collapsibles, sticky Grand
  Total + Continue footer unchanged. Mobile drawer therefore shows
  cart + checkout together.
- Cart table min-width dropped so lines fit the resizable sidebar
  (300-560px) with horizontal scroll fallback.
- Preserved: step-wise Enter, scanner/HID/mobile scanner, arrows, F2-F7,
  drag-resize/collapse/drawer, Easy Mode, hold/resume (below grid),
  single product search field (global Ctrl+K unchanged).

## Tests
- New source-order test in frontend/test/pos-layout.test.ts.
- Full recheck results recorded in checklist point 69.
- NOT TESTED: shop-device visual at laptop resolution.
