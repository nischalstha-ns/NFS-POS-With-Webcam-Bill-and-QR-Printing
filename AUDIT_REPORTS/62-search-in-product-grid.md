# 62 — Search options in the product section + Udharo Continue fix (2026-12-29)

Owner (photo of localhost POS): search suggestions dropdown overlays the
product grid — "While searching the option need to be shown in product
section not in the search". Then urgent: "The continue bottom is not
working while udharo".

## Search in product grid
- Removed the POS suggestions dropdown/combobox entirely (no
  `pos-search-results` overlay, no server pos-search fetch for typing).
  Typing in the Products-header search field live-filters the ProductGrid
  cards (name/NFS/SKU/barcode/size/color/category, token match as before).
- Relevance ranking in `filterProducts` (sort=relevance + query): exact
  barcode/SKU/NFS/variant-barcode > name prefix > name contains > variant
  size/color > category > other token match (`searchRank`).
- First enabled match highlighted on the card (ring + scrollIntoView);
  ArrowUp/Down + Home/End move the card highlight skipping out-of-stock;
  mouse hover/focus syncs it; grid Add-button arrows still work.
- Enter adds the highlighted card; an exact typed/scanned code wins and a
  variant barcode adds that size/color directly (`exactCodeMatch`).
  Enter with a query but no match does nothing (never guesses/checks out);
  empty-query Enter still advances one checkout step. Esc clears the
  query in one press. Scanner exact-add + last-scanned banner unchanged.
- Search overrides category chips (dimmed/disabled) and quick tabs;
  "Searching all products for …" is now a clear chip (× clears search);
  no-match empty state in the grid offers Clear search. Easy Mode
  unchanged (same field/grid, larger targets).

## Udharo Continue fix
Root cause: Continue/Enter `ADVANCE` is a no-op in checkout state
`PRODUCT_SEARCH` (a search query still typed), so the sidebar Continue
button looked dead — reported with Udharo selected. Also the Udharo
no-customer error was only set into `reviewError`, invisible outside the
payment step.
Fix in `advanceCheckout`:
- In `PRODUCT_SEARCH` with a bill, end the search first, then advance
  exactly one step.
- Udharo gate (`decideUdharoContinue`) at every Continue press: blank
  paid-now (full due) and partial paid-now advance with a customer
  attached; no customer blocks with the plain "Udharo needs a customer"
  message (toast on main screen, inline error on payment step) and
  focuses the customer picker; overpaid/invalid amount blocks plainly.

## Tests / recheck
- New: grid ranking + exactCodeMatch (pos-grid), search Enter/Esc +
  no-dropdown wiring (pos-keyboard), layout no-overlay (pos-layout),
  Udharo Continue blank/partial/no-customer/overpaid + wiring
  (udharo-payment).
- Frontend 298/298, `tsc --noEmit` clean, production build passes,
  i18n parity 2482/2482/2482 (no locale change).
- Backend full 229/230 (only pre-existing VM fake-IP desktop.process
  loopback failure; no backend files touched).
- NOT TESTED: shop-device visual/keyboard trial, real scanner.
