# Follow-up · Points 22–24: Stock update fix, QR moved to Codes, new NFS logo

Owner report (2026-12-25): "Stock is not working in the inventory while updating and remove the qr popup in the slide bar it needs to be in the codes and change all the logo into give image" (black NFS monogram supplied).

### Point 22: Stock not updating from Inventory

- **Review:** Product create/edit (`POST/PUT /api/products`), Inventory quick adjust (`StockAdjustModal`), product form (`ProductModal`), variant sync (`syncVariants` in `backend/src/routes/products.js`). Reproduced against a throwaway-DB backend before fixing.
- **Current Status:** Fixed and regression-tested.
- **Issues Found:**
  1. (High, fixed) **Plain-product stock always became 0 on create/edit from the product form.** Reproduction: create with `stock: 50, variants: []` → stored `0`; edit to `80` → stored `0`. Quick adjust (`{stock}` only) worked (33 → 33), which is why the bug looked intermittent.
  2. (Medium, fixed) Quick adjust on a **variant** product set `Product.stock` without touching variant stocks (25 vs variants 10+5) — POS sells against variant stock, and the next variant save silently overwrote the adjusted total.
  3. (Low, fixed) Product form stock field was editable on variant products but silently ignored (total = variant sum).
- **Root Cause:** `ProductModal` always sent `variants: []` for plain products (`variantsLoaded` was true whenever variants were loaded, even when empty), and `syncVariants` unconditionally set `Product.stock = sum(variant stocks)` — the sum of an empty list is 0. Variant-total enforcement was applied even when no variants existed.
- **Corrections Applied:**
  - Backend `syncVariants`: empty variant list + no existing variants → leave stock exactly as the payload set it. Empty list + existing variants (removing all) → delete variants (sold-variant 409 guard kept), stock = payload stock if supplied, else previous variant total.
  - Backend `PUT`: stock-only update on a product that has variants → `409` with a clear "adjust per variant" message instead of silent desync.
  - Frontend `ProductModal`: sends `variants` only when drafts exist or variants are being removed; with variants present the stock field is read-only showing the live variant sum (+ hint, en/es/ne).
  - Frontend `StockAdjustModal`: variant products now get per-size/color stock inputs; save sends the variant list, total recomputed server-side.
  - New locale keys `productModal.stockFromVariants`, `stockAdjust.perVariant` (en/es/ne, parity 1395/1395/1395).
- **Files Modified:** `backend/src/routes/products.js`, `backend/test/stock-update.test.js` (new), `frontend/components/ProductModal.tsx`, `frontend/components/StockAdjustModal.tsx`, `frontend/lib/locales/{en,es,ne}.ts`.
- **Testing:** Reproduction script before fix (create 50→0, edit 80→0, adjust-variant desync) and after fix (50→50, 80→80, adjust-variant 409, variant edit 20+7=27). New regression test `backend/test/stock-update.test.js` covers plain create/edit/adjust, variant total, per-variant edit, stock-only 409 + unchanged state, remove-all-variants keeping stock, plain edit after removal. Full suites re-run.
- **Test Results:** Pass — new test 1/1; backend **114/115** (1 pre-existing VM-only desktop loopback failure, same as Phases 2–4); frontend **38/38**; production build passes.
- **Remaining Issues:** None for this point. Purchasing receive increments `Product.stock` directly (pre-existing, variant products not split per variant — unchanged behaviour, noted in Phase 3 gaps).
- **Final Assessment:** Complete. Stock updating works for plain and variant products; the two silent-failure modes are now either correct or loudly refused.

### Point 23: Remove QR popup from sidebar, move to Codes page

- **Review:** `frontend/components/SidebarNfsQr.tsx`, its `AppShell` mount (admin-only), Codes page (`frontend/app/(app)/codes/page.tsx`, already admin-gated), reserve API (`POST /api/codes/reserve`, admin-only, unchanged).
- **Current Status:** Done. Sidebar no longer shows the QR widget for anyone; the same generator is a card at the top of the Codes page.
- **Issues Found:** (Owner preference, not a defect) Dynamic NFS QR lived in the sidebar; owner wants it in Codes.
- **Root Cause:** Phase 3 Point 12 placed it in the sidebar per the original objective; owner revised placement.
- **Corrections Applied:**
  - New `frontend/components/CodesNfsQr.tsx` — same behaviour (fresh unique NFS-00x per generation, reserved for next product, QR canvas, admin-only via page gate + API), restyled as a Codes-page card.
  - `frontend/components/SidebarNfsQr.tsx` **deleted**; import + mount removed from `AppShell.tsx`.
  - Codes page renders `<CodesNfsQr />` above the codes table (page already returns "hidden" for non-admins).
  - Locale keys renamed `sidebarQr.*` → `codesQr.*` (en/es/ne, values unchanged); backend comments/error text updated ("generate one from the Codes page"); ProductModal comment updated. API and role enforcement untouched.
- **Files Modified:** `frontend/components/CodesNfsQr.tsx` (new), `frontend/components/SidebarNfsQr.tsx` (deleted), `frontend/components/AppShell.tsx`, `frontend/app/(app)/codes/page.tsx`, `frontend/lib/locales/{en,es,ne}.ts`, `backend/src/routes/products.js`, `backend/src/routes/codes.js`.
- **Testing:** Grep confirms zero `SidebarNfsQr`/`sidebarQr` references in frontend/backend source; frontend build passes (Codes route compiled); locale parity 1395/1395/1395; backend suite pass (reserve/consume covered by existing sidebar-qr tests, API unchanged).
- **Test Results:** Pass (build + grep + suites). Visual layout of the Codes card NOT TESTED in a browser here — owner check: open Codes as admin, generate a code, confirm QR shows and the code is offered in Add Product; confirm sidebar has no QR for admin or cashier.
- **Remaining Issues:** The deleted `SidebarNfsQr.tsx` needs a deletion on GitHub (snapshot push cannot delete); until then the old file remains in the repo unused — harmless, but remove it via GitHub web UI for cleanliness.
- **Final Assessment:** Complete as requested.

### Point 24: Change all logos to owner's NFS monogram

- **Review:** Every logo/icon asset and reference: `docs/logo.{png,svg}`, `frontend/public/logo.{png,svg}`, `frontend/app/icon.png`, `frontend/app/apple-icon.png`, `frontend/app/favicon.ico`, `casaos/icon.png`, `packaging/tray/icon.png`, UI `<Image src="/logo.png">` (AppShell ×2, login, onboarding), README header image, PWA manifest icon, CasaOS compose icon URL. Receipts/labels carry text branding only (no logo image) — verified by grep.
- **Current Status:** Done locally. Source: owner's supplied image (black NFS monogram on white, 474×474 WebP).
- **Issues Found:** (Owner request) Previous generated green "NFS + barcode" logo replaced everywhere. Also: CasaOS icon URL still pointed at upstream NodeDR repo CDN; UI used `rounded-full` crop which would clip the monogram.
- **Root Cause:** Phase 3 rebrand generated a placeholder logo; owner now supplied the real one.
- **Corrections Applied:**
  - Generated from source with Pillow: white background → transparent (alpha from luminance, cleaned thresholds), trimmed, 4% padding, square canvas.
  - `docs/logo.png`, `frontend/public/logo.png`, `frontend/app/icon.png`, `casaos/icon.png` — 512×512 transparent PNG.
  - `frontend/app/apple-icon.png` — 180×180 on white (Apple opaque convention).
  - `packaging/tray/icon.png` — 64×64 transparent.
  - `frontend/app/favicon.ico` — multi-size 16/32/48/64.
  - `docs/logo.svg`, `frontend/public/logo.svg` — SVG embedding the 512 PNG (data URI), same artwork.
  - UI image classes: `rounded-full`/`rounded-md` → `object-contain` (AppShell, login, onboarding) so the monogram is not circle-cropped.
  - `casaos/docker-compose.yml` icon URL repointed to this repo (`nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing@main/casaos/icon.png`).
  - CasaOS thumbnail/screenshots left as-is (app screenshots, not logos).
- **Files Modified:** Binary: `docs/logo.png`, `frontend/public/logo.png`, `frontend/app/icon.png`, `frontend/app/apple-icon.png`, `frontend/app/favicon.ico`, `casaos/icon.png`, `packaging/tray/icon.png`. Text: `docs/logo.svg`, `frontend/public/logo.svg`, `frontend/components/AppShell.tsx`, `frontend/app/login/page.tsx`, `frontend/app/onboarding/page.tsx`, `casaos/docker-compose.yml`.
- **Testing:** File inspection — sizes/modes verified (512 RGBA, alpha range 0–255, apple 180, tray 64, ico multi-size); frontend production build passes with new assets (icon/apple-icon routes emitted).
- **Test Results:** Partially Verified — assets generated and build-verified; **visual check in UI NOT TESTED** here. Owner check: sidebar/login logo, browser tab favicon, README on GitHub after upload.
- **Remaining Issues:** **Binary files cannot be pushed via the GitHub snapshot tool** — the 7 binary files above must be uploaded via GitHub web UI (same paths) by the owner/parent; until then GitHub still shows the old logo PNGs (SVG + code changes push normally). Dark-mode: black monogram on transparent may be low-contrast on dark sidebar — owner to confirm visually; a white variant can be generated if needed.
- **Final Assessment:** Complete locally; pending binary upload + owner's visual confirmation.
