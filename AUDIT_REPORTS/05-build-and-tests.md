# Phase 2 — Build & Tests

Environment: Node v24.22.1, npm 10.9.4, Linux x64 VM (4 vCPU). Owner approved executing project code on 2026-12-25. Nothing pushed to GitHub.

### Point 1: Backend dependency install
- **Review:** `npm ci` in `backend/` (341 packages, lockfile present).
- **Current Status:** Plain `npm ci` fails repeatedly in this VM: `@prisma/engines` postinstall download of the schema-engine binary from binaries.prisma.sh is reset (`ECONNRESET`) through the VM egress proxy (5 attempts). `curl` to the same URL succeeds instantly.
- **Issues Found:** [Medium, environment] Prisma engine download via Node fetch is unreliable behind this proxy. Not a project code bug; a normal shop/CI network is unaffected. Workaround used: `npm ci --ignore-scripts`, `npm rebuild better-sqlite3` (native binding), manual `curl` download of `schema-engine-debian-openssl-3.0.x` into `node_modules/@prisma/engines/`, then `npx prisma generate` (succeeded, client v7.10.1).
- **Root Cause:** Proxy resets the large Node-fetch download; curl path is unaffected.
- **Corrections Applied:** None in project code (environment workaround only, documented here).
- **Files Modified:** None (node_modules only).
- **Testing:** `npm ci`, retries, `--ignore-scripts` install, `npm rebuild better-sqlite3`, `npx prisma generate`, `require('@prisma/client')`.
- **Test Results:** Partially Verified — install completes with workaround; clean `npm ci` NOT TESTED on an unrestricted network.
- **Remaining Issues:** Re-verify plain `npm ci` on owner's machine/CI in Phase 4.
- **Final Assessment:** Backend runnable; install path documented.

### Point 2: Frontend dependency install
- **Review:** `npm ci` in `frontend/` (434 packages).
- **Current Status:** Clean install in 36s. One deprecation warning (`@types/jsbarcode` stub).
- **Issues Found:** [Low] Redundant `@types/jsbarcode` (jsbarcode ships own types).
- **Root Cause:** Upstream dependency choice.
- **Corrections Applied:** TypeScript pinned `^7.0.2` → `^5.9.3` (see Point 5); lockfile updated by npm.
- **Files Modified:** `frontend/package.json`, `frontend/package-lock.json`.
- **Testing:** `npm ci --no-audit --no-fund` exit 0.
- **Test Results:** Pass.
- **Remaining Issues:** Remove `@types/jsbarcode` in Phase 3 cleanup (optional).
- **Final Assessment:** Complete.

### Point 3: Backend test suite (baseline → final)
- **Review:** `npm test` (`node --test test/*.test.js`), 15 upstream files + new `test/nfs.test.js`.
- **Current Status:** Baseline 102/104 pass. Final **107/109 pass** (109 includes 5 new NFS tests; the 2 failures are analysed below — one is fixed by a test update, leaving 1 environment failure; see regression note).
- **Issues Found:**
  - [High, fixed] `permissions` test failed: cashier could see `purchasePrice` — NFS serializer bypassed upstream cost-hiding (see 06 Point 6).
  - [Medium, environment] `desktop.process` loopback test fails in this VM: server binds `HOST=127.0.0.1` correctly, but connecting to the VM's fake-IP interface (198.19.0.2) succeeds through the VM network intercept, so "must not be reachable" assertion trips. Pre-existing baseline failure, unrelated to project code.
  - [Low, fixed] `update API: unreachable updater` expected 502; after fail-closed token change it correctly returned 501 until the test was updated to set a token.
- **Root Cause:** NFS layer replaced `productFor()` with `withNfs()`; VM network; intentional behaviour change.
- **Corrections Applied:** Serializer composition (06/6); `backend/test/update.test.js` sets `UPDATER_TOKEN`; new `backend/test/nfs.test.js` (5 tests).
- **Files Modified:** `backend/src/routes/products.js`, `backend/test/update.test.js`, `backend/test/nfs.test.js` (new).
- **Testing:** Full suite run twice (baseline + final); `node --test test/update.test.js test/nfs.test.js` → 11/11 pass after test fix.
- **Test Results:** Partially Verified — 107/109 in full run; updated update+nfs subset 11/11; desktop loopback failure is environment-only and remains.
- **Remaining Issues:** Re-run desktop loopback test on a normal network (Phase 4 / owner machine).
- **Final Assessment:** Suite healthy; no project-code failures remain.

### Point 4: Frontend tests + typecheck
- **Review:** `npm test` (4 files), `npx tsc --noEmit`.
- **Current Status:** Tests **38/38 pass**. Typecheck initially would fail on codes page type mismatch (fixed, 06/7); final `tsc --noEmit` exit 0.
- **Issues Found:** [Medium, fixed] `codes/page.tsx` state typed `CodeRow[]` but used as `{products: CodeRow[]}`.
- **Root Cause:** NFS layer type error.
- **Corrections Applied:** Correct state type; removed unused `Product` import.
- **Files Modified:** `frontend/app/(app)/codes/page.tsx`.
- **Testing:** `npm test`, `npx tsc --noEmit`.
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Complete.

### Point 5: Frontend lint
- **Review:** `npm run lint` (ESLint 10 + eslint-config-next).
- **Current Status:** Baseline: lint **crashed** (`TypeError: Cannot read properties of undefined (reading 'Cjs')` in typescript-eslint) because TypeScript 7 is incompatible with the bundled typescript-eslint. After pinning TypeScript `^5.9.3`, lint runs: **9 errors, 5 warnings** (was 6 warnings; one fixed).
- **Issues Found:** [High, fixed] Lint toolchain broken by TS7. Remaining 9 errors are `react-hooks/set-state-in-effect` / memoization / impure-render findings, mostly upstream files (branches, orders, pos, settings, display, UpdateBanner) plus codes page; 5 unused-var warnings.
- **Root Cause:** Dependency incompatibility; upstream code predates the stricter react-hooks compiler rules.
- **Corrections Applied:** TypeScript pin to 5.9.3 (Next 16 supports it; build + typecheck verified after).
- **Files Modified:** `frontend/package.json`, `frontend/package-lock.json`.
- **Testing:** `npm run lint` before (crash) and after (14 problems reported, no crash).
- **Test Results:** Partially Verified — lint executes; 9 upstream style errors remain open.
- **Remaining Issues:** Fix or explicitly waive the 9 react-hooks errors in Phase 3 (they are not runtime bugs; several are legitimate localStorage/effect patterns).
- **Final Assessment:** Toolchain repaired; findings documented, not hidden.

### Point 6: Frontend production build
- **Review:** `npm run build` (Next.js 16.5.3, Turbopack).
- **Current Status:** Baseline build **failed**: duplicate `ScanBarcode` import in `components/AppShell.tsx:30` (NFS layer). After fix: build passes in ~49s, TypeScript pass, 24 routes generated (incl. `/codes`, `/pos`, `/inventory`).
- **Issues Found:** [Critical-for-build, fixed] Duplicate import made the frontend unbuildable as committed.
- **Root Cause:** NFS nav item added without removing the existing import.
- **Corrections Applied:** Removed duplicate import line.
- **Files Modified:** `frontend/components/AppShell.tsx`.
- **Testing:** `npm run build` before (fail) and after (exit 0, route table recorded).
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Complete. The repo as committed could not build; now it can.

### Point 7: Backend boot check
- **Review:** `node src/server.js` against throwaway SQLite (via test helpers + offline run).
- **Current Status:** Boots, `/api/health` → `{"status":"ok","version":"1.7.0"}`. Boot-to-healthy ≈2.2s including migrate in test harness.
- **Issues Found:** [Medium, fixed] Boot log showed `sqlite pragma setup failed: Safety level may not be changed inside a transaction` — the chained pragma setup aborted, so `busy_timeout`/`temp_store` never applied. Fixed with independent per-pragma attempts + retry (`backend/src/lib/prisma.js`); warning gone in later runs.
- **Root Cause:** Pragma chain raced first queries; one failure skipped the rest.
- **Corrections Applied:** Independent pragma loop with 3 attempts each.
- **Files Modified:** `backend/src/lib/prisma.js`.
- **Testing:** Multiple boots in functionality + offline runs; log inspected.
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Complete.

### Point 8: Dependency vulnerability audit
- **Review:** `npm audit` both sides.
- **Current Status:** Blocked by VM proxy policy (`403 POST /-/npm/v1/security/audits/quick not permitted`).
- **Issues Found:** Cannot obtain advisory data in this environment.
- **Root Cause:** Environment egress policy, not project.
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** `npm audit` attempted backend + frontend.
- **Test Results:** NOT TESTED.
- **Remaining Issues:** Run `npm audit` on owner machine / CI (Phase 4). Phase 1 version-reading assessment stands meanwhile.
- **Final Assessment:** Open, with reason recorded.
