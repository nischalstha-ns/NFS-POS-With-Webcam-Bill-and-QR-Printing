# Phase 3 · Point 12: Dynamic sidebar NFS QR (admin only)

### Point 12: Dynamic sidebar barcode/QR, unique NFS-00x, admin panel only

- **Review:** Existing NFS allocation (`lib/nfs.js` counter), codes routes (admin-only), AppShell sidebar, ProductModal NFS field.
- **Current Status:** Done. Admin sidebar shows an NFS code card with a "Generate new NFS QR" button; every click reserves a fresh, never-before-issued NFS-00x code and renders its QR dynamically. Cashiers never see the card (AppShell renders it only for `role === "admin"`) and the API enforces admin-only independently.
- **How codes are consumed (design decision):** Reserved-for-next-product, not display-only. `POST /api/codes/reserve` allocates from the same never-reused counter and stores a `ReservedNfsCode` row (migration `20261225010000_reserved_nfs_codes`). Product entry (admin) offers a reserved-code picker; creating the product with `reservedNfsCode` consumes the reservation atomically in the same transaction, so a pre-printed sidebar label matches the product. Unused reservations stay reserved forever and are never reissued (counter already moved past them; gaps are expected, consistent with existing NFS semantics). Auto-allocation unchanged when no reserved code is picked.
- **Issues Found:**
  1. (Medium, handled) A cashier with inventory permission could otherwise consume/guess a reserved code at product create — refused with 403 (NFS is admin-only; silent ignore would hide the attempt).
  2. (Low, handled) Reusing a consumed code or inventing one — 409 / 400 with clear messages, transaction rolls back (no half-created product).
- **Root Cause:** N/A — new feature; existing `/codes/generate` allocated without reserving, so a generated code could never be attached to a product.
- **Corrections Applied:** Schema + migration; `POST /api/codes/reserve`, `GET /api/codes/reserved` (admin-only router); product create consumes reservation; `SidebarNfsQr` component (QR via existing BarcodeCanvas/qrcode, code text, hint, failure state) mounted admin-only in AppShell; ProductModal reserved-code select (add mode, admin only); locale keys `sidebarQr.*` + `productModal.reservedNfs*` in en/es/ne.
- **Files Modified:** `backend/prisma/schema.prisma`, migration (new), `backend/src/routes/codes.js`, `backend/src/routes/products.js`, `backend/test/sidebar-qr.test.js` (new); frontend `components/SidebarNfsQr.tsx` (new), AppShell, ProductModal, useProducts, locales (3).
- **Testing:** Backend HTTP test: two generations differ; cashier reserve/list/consume all 403; reserved list newest-first; unknown code 400; consume attaches exact code; consumed code leaves list and reuse is 409; auto-allocation never collides with reserved. Frontend typecheck.
- **Test Results:** Pass — `node --test test/sidebar-qr.test.js` 1/1, typecheck clean. Visual sidebar check on device NOT TESTED — owner: log in as admin (card visible, QR changes each click) and as cashier (no card).
- **Remaining Issues:** Reserved codes have no expiry/cancel (by design — never reissue); a long unused list is capped at 100 shown. Printing the sidebar QR directly (vs Codes page label) is browser print only.
- **Final Assessment:** Complete. Dynamic, unique every time, admin-only in UI and API, and the code is actually usable at product entry.
