# Phase 2 — Critical + High Fixes

Each fix verified by tests. Secret values are never reproduced in this report.

### Point 1: CRITICAL — NFS label page sent `[object Promise]`
- **Review:** `backend/src/routes/codes.js:40`, `backend/src/lib/nfsLabel.js` `htmlLabelPage()`.
- **Current Status:** Was broken: async function called without `await`, `res.send(Promise)`.
- **Issues Found:** Admin label printing completely non-functional.
- **Root Cause:** Missing `await` in NFS layer route.
- **Corrections Applied:** `const html = await htmlLabelPage({...})`.
- **Files Modified:** `backend/src/routes/codes.js`.
- **Testing:** New regression tests: unit (`htmlLabelPage` resolves to HTML, name escaped) + integration (admin GET `/api/codes/:id/label` returns HTML containing the NFS code, no `[object Promise]`; cashier 403). Also exercised in functionality run and offline run.
- **Test Results:** Pass (`backend/test/nfs.test.js` 5/5).
- **Remaining Issues:** Physical label printing NOT TESTED (owner printer).
- **Final Assessment:** Fixed and regression-tested.

### Point 2: HIGH — EAN-13 barcode encoder wrong
- **Review:** `backend/src/lib/nfsLabel.js` encoder tables and rendering.
- **Current Status:** Was wrong three ways: 18-char left parity table, right half alternating L/R, no check digit; bar widths also non-uniform (module width depended on bit value).
- **Issues Found:** Printed barcodes would almost certainly not scan.
- **Root Cause:** Hand-rolled encoder written from memory, untested.
- **Corrections Applied:** Rewrote per ISO/IEC 15420: correct L/G/R tables, 6-char parity patterns, check-digit computation, input normalisation (12 digits → append check; 13 digits → correct check; NFS code → zero-padded valid EAN-13), uniform 95-module rendering with merged bar runs. Exported `ean13CheckDigit`, `normalizeEan13`, `encodeEan13` for testing.
- **Files Modified:** `backend/src/lib/nfsLabel.js`.
- **Testing:** Known GS1 vectors: `590123412345`→check 7, `400638133393`→check 1; full 95-module pattern asserted segment-by-segment for `5901234123457` (guards, parity LGGLLG left half, R right half, centre); wrong check digit corrected; NFS input normalises validly.
- **Test Results:** Pass.
- **Remaining Issues:** Scan test with a real scanner/phone on a printed label NOT TESTED (owner hardware). Note: barcode printed is the product barcode normalised to EAN-13; QR carries the NFS code itself.
- **Final Assessment:** Fixed to spec and unit-tested.

### Point 3: HIGH — `ensureCounter()` used global client inside transactions
- **Review:** `backend/src/lib/nfs.js` `ensureCounter`, `allocateNfsCode`, `backfillNfs`.
- **Current Status:** `ensureCounter()` always used global `prisma`, even when called from `backfillNfs()`'s transaction — second-connection write while the transaction holds SQLite's write lock (busy/deadlock risk), plus an extra write per allocation.
- **Issues Found:** Lock contention risk on backfill/restore; wasted write per code.
- **Root Cause:** Helper didn't accept the transaction client.
- **Corrections Applied:** `ensureCounter(client = prisma)`; `allocateNfsCode(tx)` passes `tx`. Allocation remains a single atomic UPDATE … RETURNING.
- **Files Modified:** `backend/src/lib/nfs.js`.
- **Testing:** Integration test: clear a product's NFS code directly in DB, run `backfillNfs()` in a separate process → `{first:1, second:0}` (idempotent), fresh code issued (old code never reused). Allocation uniqueness also covered in product-create test.
- **Test Results:** Pass.
- **Remaining Issues:** Extra ensure-write per allocation remains (correctness over micro-optimisation; counter row is seeded by migration, the INSERT is a no-op check). Acceptable.
- **Final Assessment:** Fixed and tested.

### Point 4: HIGH — Hardcoded shared UPDATER_TOKEN in public compose files
- **Review:** `docker-compose.yml`, `casaos/docker-compose.yml`, `updater/server.js`, `backend/src/lib/update.js`, README.
- **Current Status:** Was a known shared value committed in both compose files (value redacted here). Updater already failed closed on empty token (401 for all), but backend reported `canUpdate` based only on `UPDATER_URL`.
- **Issues Found:** Anyone could read the token from the public repo; it added no protection to a Docker-socket-controlling sidecar.
- **Root Cause:** Convenience default shipped as a real secret.
- **Corrections Applied:**
  - Both compose files: `UPDATER_TOKEN: "${UPDATER_TOKEN:-}"` — no default secret.
  - Backend `updaterConfigured()` now also requires `UPDATER_TOKEN` (fail-closed: no token → `canUpdate:false`, apply returns 501 with guidance, no broken button).
  - New root `.env.example` with generation instructions (`openssl rand -hex 32`); README updated (removed "the default is fine on a LAN").
  - CasaOS: token must be set to the same unique value on backend + updater services; until set, updates are disabled (install still runs).
- **Files Modified:** `docker-compose.yml`, `casaos/docker-compose.yml`, `backend/src/lib/update.js`, `README.md`, `.env.example` (new), `backend/test/update.test.js`.
- **Testing:** YAML validity parsed for both compose files (services listed); update tests 11/11 with token set; functionality run verified `canUpdate:false` without token. `docker compose config` NOT TESTED (Docker not installed in VM).
- **Test Results:** Partially Verified (compose runtime not tested; logic + YAML verified).
- **Remaining Issues:** Owner must generate and set the token before using in-app updates; CasaOS env UX for the shared value should be confirmed on a real CasaOS box. The old shared value must be treated as public forever — never reuse it.
- **Final Assessment:** Fixed fail-closed; deployment step documented.

### Point 5: HIGH — Version skew + update checker phoning upstream
- **Review:** `frontend/package.json` (0.1.0) vs backend/CasaOS (1.7.0); `backend/src/lib/update.js` automatic GitHub check.
- **Current Status:** Frontend version aligned to **1.7.0** (package.json + lockfile). Update check is now **opt-in**: `UPDATE_CHECK_ENABLED=true` (passed through root compose, default `false`) or an explicit `UPDATE_CHECK_URL`. When disabled, `getStatus` returns immediately with `latest:null, checkEnabled:false, checkedAt:null` and makes **no network call**; banner stays hidden; Settings > Updates still shows current version. Applying an update requires the check to be enabled (it needs a target version) — documented in `.env.example`.
- **Issues Found:** Meaningless frontend version; automatic outbound call contradicted the offline claim and pointed at upstream releases (wrong channel for NFS-POS).
- **Root Cause:** Upstream defaults carried over unchanged.
- **Corrections Applied:** Version alignment; opt-in gate in `updateCheckEnabled()`; compose passthrough; `.env.example` documentation; frontend `UpdateStatus` type updated (`checkedAt: string | null`, `checkEnabled?`).
- **Files Modified:** `frontend/package.json`, `frontend/package-lock.json`, `backend/src/lib/update.js`, `docker-compose.yml`, `.env.example`, `frontend/hooks/useUpdate.ts`.
- **Testing:** Functionality + offline runs: status returns `checkEnabled:false, latest:null` with network blocked and unblocked; existing update tests (which set `UPDATE_CHECK_URL`) still pass 11/11.
- **Test Results:** Pass.
- **Remaining Issues:** Phase 3 rebrand must repoint `UPDATE_REPO`/image names to the NFS-POS channel before enabling checks in production.
- **Final Assessment:** Fixed; decision documented (offline-by-default wins over update nagging).

### Point 6: HIGH (found in Phase 2) — Cashier could see purchase price
- **Review:** `backend/src/routes/products.js` serializer, `backend/src/lib/serialize.js`.
- **Current Status:** NFS `withNfs()` replaced upstream `productFor()`, so `purchasePrice` (margin data) leaked to cashiers on list/scan/barcode/low-stock/create/update responses; 409 conflict responses returned raw products including `nfsCode`.
- **Issues Found:** Margin-data exposure to any authenticated cashier; caught by the existing upstream permissions test failing at baseline.
- **Root Cause:** NFS layer rewrote serialization instead of composing with it.
- **Corrections Applied:** `withNfs` now composes `productFor(user, product)` first, then applies NFS visibility; 409 responses serialized the same way; `productFor` import moved to file top (was mid-file).
- **Files Modified:** `backend/src/routes/products.js`.
- **Testing:** Upstream permissions test passes again; new NFS test asserts cashier list/scan contain neither `nfsCode` nor `purchasePrice`.
- **Test Results:** Pass.
- **Remaining Issues:** None known; other product-carrying routes already used `productFor`/`invoiceFor` per Phase 1.
- **Final Assessment:** Fixed and regression-tested.

### Point 7: Build-breaking NFS frontend defects
- **Review:** `frontend/components/AppShell.tsx`, `frontend/app/(app)/codes/page.tsx`.
- **Current Status:** Duplicate `ScanBarcode` import broke `next build`; codes page state type mismatch would break typecheck.
- **Issues Found:** Frontend as committed could not build.
- **Root Cause:** NFS layer edits without a build run.
- **Corrections Applied:** Removed duplicate import; corrected state type; removed unused import.
- **Files Modified:** `frontend/components/AppShell.tsx`, `frontend/app/(app)/codes/page.tsx`.
- **Testing:** `npm run build` exit 0 (24 routes); `tsc --noEmit` exit 0; frontend tests 38/38.
- **Test Results:** Pass.
- **Remaining Issues:** 9 upstream react-hooks lint errors remain (05 Point 5).
- **Final Assessment:** Fixed.

### Point 8: SQLite pragma setup silently aborting
- **Review:** `backend/src/lib/prisma.js`.
- **Current Status:** Chained pragmas aborted on `synchronous` ("may not be changed inside a transaction") during boot race; `busy_timeout` never applied — undermining the lock-contention assumptions in Phase 1.
- **Issues Found:** [Medium] Busy timeout/temp_store not set in practice.
- **Root Cause:** Single promise chain, no per-pragma isolation.
- **Corrections Applied:** Independent per-pragma attempts with retry; failures logged per pragma.
- **Files Modified:** `backend/src/lib/prisma.js`.
- **Testing:** Manual pragma readback (WAL on, synchronous=NORMAL, busy_timeout=5000); boot logs clean in subsequent runs; full backend suite still passes (107/109, env failure only).
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Fixed.
