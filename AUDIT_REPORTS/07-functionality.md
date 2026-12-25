# Phase 2 — Functionality Audit

Method: real backend booted against a throwaway SQLite DB, exercised over HTTP with cookie-jar clients (admin + cashier). Exercise script: 35 checks, **35/35 pass** (final run). Frontend verified by production build route table + offline `/login` serve; interactive UI click-testing NOT TESTED (no browser in this environment) — Phase 3/owner device.

### Point 1: Authentication & roles
- **Review:** Register first admin, login, wrong password, second registration, cashier creation (password-confirm), anonymous access.
- **Current Status:** All behave correctly: anon 401, wrong password 401, second register blocked, cashier role enforced (403 on product create, returns, codes, label).
- **Issues Found:** None in exercised paths. Phase 1 first-boot registration window remains a deployment note (create admin immediately after install).
- **Root Cause:** n/a.
- **Corrections Applied:** None needed.
- **Files Modified:** None.
- **Testing:** HTTP exercise (7 checks) + upstream auth tests in suite.
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Verified.

### Point 2: Products CRUD + NFS allocation
- **Review:** Create (NFS-001, NFS-002 sequential/unique), duplicate barcode 409, partial update stock adjust (taxRate preserved), delete unused 204, delete invoiced 409, standalone code generation (NFS-003).
- **Current Status:** All correct. NFS codes permanent/unique; deleted product codes never reused (backfill test proves fresh allocation).
- **Issues Found:** Serializer leak (fixed, 06/6).
- **Root Cause:** See 06/6.
- **Corrections Applied:** Serializer composition.
- **Files Modified:** `backend/src/routes/products.js`.
- **Testing:** HTTP exercise + `backend/test/nfs.test.js`.
- **Test Results:** Pass.
- **Remaining Issues:** Size/color variants are Phase 3 feature 11.
- **Final Assessment:** Verified.

### Point 3: Inventory / stock
- **Review:** Stock adjust via partial PUT, decrement on sale (12→10), oversell blocked, restore on return (10→11).
- **Current Status:** Correct in all exercised paths; split-line oversell covered by upstream test.
- **Issues Found:** None.
- **Root Cause:** n/a.
- **Corrections Applied:** Pragma fix (busy_timeout) hardens concurrent writes (06/8).
- **Files Modified:** `backend/src/lib/prisma.js`.
- **Testing:** HTTP exercise + upstream stock tests.
- **Test Results:** Pass.
- **Remaining Issues:** Concurrent-till stress NOT TESTED.
- **Final Assessment:** Verified.

### Point 4: Checkout / invoice math
- **Review:** Sale 2 × Rs 2,000, 13% tax, GST enabled; invoice fields; partial payment due.
- **Current Status:** Selling price is tax-inclusive: subtotal/total Rs 4,000, tax extracted into `taxAmount`, `amountPaid` capped at total, due 0. Partial payment (Rs 400 on Rs 1,000) → due Rs 600. Invoice numbering `INV-2026-00001`.
- **Issues Found:** Checkout before shop-settings onboarding returns clear 400 "Shop settings not configured" (correct behaviour, noted for setup docs).
- **Root Cause:** n/a.
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** HTTP exercise with field inspection; upstream checkout/settlement tests pass.
- **Test Results:** Pass.
- **Remaining Issues:** Discount/exchange flows: discount covered upstream; exchange highlight is Phase 3 feature 13. Money-as-Float schema concern from Phase 1 remains (rounding handled by round2 in exercised paths).
- **Final Assessment:** Verified for exercised paths.

### Point 5: Returns
- **Review:** Return 1 unit with password confirm; stock restore; cashier blocked.
- **Current Status:** Refund Rs 2,000, stock restored, cashier 403.
- **Issues Found:** None.
- **Root Cause:** n/a.
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** HTTP exercise + upstream returns tests.
- **Test Results:** Pass.
- **Remaining Issues:** Exchange (return+resale in one bill) exists upstream via checkout returns; sidebar prominence is Phase 3.
- **Final Assessment:** Verified.

### Point 6: Customers & dues
- **Review:** Customer auto-recorded from sale phone, due accumulation, settle-due, due cleared.
- **Current Status:** Due Rs 600 recorded, settled to 0.
- **Issues Found:** None.
- **Root Cause:** n/a.
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** HTTP exercise.
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Verified.

### Point 7: Search & scan lookup
- **Review:** `GET /api/products?q=` by name and category; `/scan/:code` by barcode; cashier visibility on scan.
- **Current Status:** Name/category search correct; scan lookup correct; cashier scan hides NFS code + cost.
- **Issues Found:** Search covers name/barcode/category only — global every-section search is Phase 3 feature 14.
- **Root Cause:** Upstream scope.
- **Corrections Applied:** None (Phase 3).
- **Files Modified:** None.
- **Testing:** HTTP exercise.
- **Test Results:** Pass (current scope).
- **Remaining Issues:** Global search pending Phase 3.
- **Final Assessment:** Verified within current scope.

### Point 8: Codes & labels (admin vs non-admin)
- **Review:** `/api/codes`, `/api/codes/generate`, `/api/codes/:id/label` as admin and cashier.
- **Current Status:** Admin gets HTML label with QR + NFS code + barcode; cashier 403 on all code endpoints.
- **Issues Found:** Critical await bug + EAN encoder (both fixed, 06/1–2).
- **Root Cause:** NFS layer defects.
- **Corrections Applied:** See 06/1–2.
- **Files Modified:** `backend/src/routes/codes.js`, `backend/src/lib/nfsLabel.js`.
- **Testing:** HTTP exercise + NFS tests + offline run.
- **Test Results:** Pass.
- **Remaining Issues:** Physical print/scan NOT TESTED (owner hardware). Dynamic sidebar QR is Phase 3 feature 12.
- **Final Assessment:** Verified server-side.

### Point 9: API keys
- **Review:** Create scoped key (`products:read`), list keys.
- **Current Status:** Creation works with password confirm; list does not expose plaintext key material. Invalid scope correctly rejected 400.
- **Issues Found:** None.
- **Root Cause:** n/a.
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** HTTP exercise + upstream external-API tests (scopes enforced, idempotent bills).
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Verified.

### Point 10: Frontend routes / UI
- **Review:** Production build route table; offline serve of `/login`.
- **Current Status:** 24 routes build (dashboard, pos, inventory, codes, customers, orders, purchasing, reports, sales, settings, branches, team, warranty, display, login, onboarding…). `/login` served 200 (13,063 bytes) with external network blocked; no external script sources in HTML.
- **Issues Found:** Build was broken at baseline (fixed 06/7).
- **Root Cause:** Duplicate import.
- **Corrections Applied:** See 06/7.
- **Files Modified:** `frontend/components/AppShell.tsx`, codes page.
- **Testing:** `next build`, offline curl.
- **Test Results:** Partially Verified — routes exist and serve; interactive clicking/forms/webcam NOT TESTED (no browser here).
- **Remaining Issues:** UI walkthrough on owner device; webcam scanning needs HTTPS profile or localhost.
- **Final Assessment:** Server-side verified; UI interaction pending.

### Point 11: Offline runtime proof
- **Review:** Full stack in a network namespace with only loopback (`unshare -rn`); external fetch confirmed blocked (curl example.com → 000).
- **Current Status:** With **no external network**: Prisma migrate deploy OK, backend health OK, register, login, shop settings, product create (NFS-001), sale (INV-2026-00001), update status (check disabled, no call), frontend `/login` 200. Core POS is offline at runtime, not just by inspection.
- **Issues Found:** Install/build still needs internet once (npm + Prisma engine); opt-in features (email, lookup, FX, webhooks, sync, tunnel) need network by design and fail soft per Phase 1.
- **Root Cause:** n/a.
- **Corrections Applied:** Update check opt-in (06/5) removes the last automatic outbound call.
- **Files Modified:** `backend/src/lib/update.js`, compose, `.env.example`.
- **Testing:** Network-namespace run described above.
- **Test Results:** Pass (core flows); opt-in network features NOT TESTED offline beyond fail-soft inspection.
- **Remaining Issues:** Phone-camera-over-LAN still needs Caddy HTTPS profile (Phase 1 finding stands).
- **Final Assessment:** **Fully offline for core shop operation — proven at runtime.**
