# Phase 1 Audit — 02 Code Quality

- **Method:** Read-only inspection. Key files read in full: `backend/src/server.js`, `middleware/auth.js`, `lib/nfs.js`, `lib/nfsLabel.js`, `routes/codes.js`, `routes/auth.js` (partial), `lib/secret.js`, `lib/secretBox.js`, `lib/apiKey.js`, `lib/productImages.js`, `updater/server.js`, manifests/configs. Grep scans across all source for TODO/FIXME, raw SQL, XSS sinks, external URLs, env vars, `any`/ts-ignore.
- **Issues in this report:** 16 (Critical 1, High 3, Medium 7, Low 5)

---

### Point 1: Syntax and logic error scan

- **Review:** Key-file reading + pattern greps. Full compile check is Phase 2.
- **Current Status:** Upstream code is mature, heavily commented, defensive (timing-safe compares, uniform login errors, raw-body HMAC). NFS layer is newer and visibly less reviewed.
- **Issues Found:**
  - [Critical] `backend/src/routes/codes.js:40-47` — `htmlLabelPage()` is `async` (nfsLabel.js:39) but called **without `await`**; `res.send(html)` sends a Promise object, so the printable NFS label page returns `[object Promise]` instead of HTML. The admin label-print feature is broken as written.
  - [High] `backend/src/lib/nfsLabel.js:11,17-18` — hand-rolled EAN-13 encoder is wrong: `LEFT_TABLE` entries are 18 chars (EAN-13 left pattern must be 6), right half alternates L/R tables (must be R only), and no check digit is computed. Printed barcodes will almost certainly not scan.
  - [Medium] `backend/src/routes/codes.js:14-19` — comment says "newest first", query orders `nfsCode: 'asc'` (oldest first). Also string ordering breaks past NFS-999 (NFS-1000 sorts before NFS-999).
  - [Medium] Money and stock are `Float` throughout Prisma schema (prices, totals, dues) — binary floating-point rounding on currency; mitigated partly by `round2` helpers, but schema-level risk remains.
  - [Low] `codes.js:62` — `copies: Number(req.query.copies) || 1` accepts negative/huge values unchecked (label printer spam).
- **Root Cause:** NFS layer written quickly without tests (no test file covers nfs/codes) and without running the label flow.
- **Corrections Applied:** None — read-only phase; fix scheduled Phase 2 (first fix batch).
- **Files Modified:** None.
- **Testing:** Code reading only. Compile/runtime confirmation NOT TESTED (Phase 2).
- **Test Results:** Partially Verified (bugs identified by reading; not reproduced by execution).
- **Remaining Issues:** All above.
- **Final Assessment:** Upstream quality is high; NFS layer has one feature-breaking bug and one likely-unscannable barcode.

### Point 2: Naming and formatting consistency

- **Review:** File/function naming across frontend/backend; formatting configs.
- **Current Status:** Consistent conventions: backend CommonJS single-quote/semicolon, frontend TSX double-quote; route/lib/component naming is predictable. ESLint flat config (Next core-web-vitals + TS) exists for frontend.
- **Issues Found:**
  - [Medium] No formatter config (Prettier) and no backend lint config at all — backend style is convention-only; NFS files already drift (mixed comment style, dead imports).
  - [Low] Mixed naming eras: `nodedr_*` identifiers (cookie `nodedr_session`, env `NODEDR_*`, cache `nodedr-portal-v1`) vs NFS names — rebrand must decide which internal names change (changing cookie name logs everyone out).
  - [Low] `frontend/lib/locales/en.ts` and `es.ts` are both exactly 1,428 lines — key parity looks maintained, but nothing enforces it in CI.
- **Root Cause:** Upstream relies on editor discipline; fork has no CI gate.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Config listing + reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Readable and consistent; needs a lint/format gate before Phase 3 feature work.

### Point 3: Duplicated code

- **Review:** Cross-cutting helpers frontend vs backend; label/print paths.
- **Current Status:** Some duplication is structural (frontend `lib/format.ts` vs backend `lib/format.js`, `region.ts`/`region.js`, `settle.ts`/`settlement.js`, quote/pricing logic) because browser and server both need it.
- **Issues Found:**
  - [Medium] Pricing/settlement logic exists on both sides (`frontend/lib/quote.ts`, `settle.ts` vs `backend/src/lib/pricing.js`, `settlement.js`, `checkout.js` 527 lines) — divergence risk: POS preview total vs server-charged total.
  - [Low] Two compose files (root + CasaOS) duplicate service definitions (see 01 Point 8).
  - [Low] `escapeHtml` reimplemented in `nfsLabel.js:35` while `lib/format.js` already exports `esc` (used by scheduler) — NFS layer didn't reuse it.
- **Root Cause:** No shared package between frontend/backend; NFS layer written standalone.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Grep + reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Duplication is manageable but pricing parity must be test-covered in Phase 2.

### Point 4: Modularity and SOLID assessment

- **Review:** Route/lib separation, component structure, god-files.
- **Current Status:** Backend: thin routes over lib services (checkout, stock, settlement, reports) — good separation. Frontend: hooks per resource (useProducts, useInvoices…), shared UI primitives in `components/ui/`.
- **Issues Found:**
  - [Medium] God-files: `pos/page.tsx` 895 lines, `settings/page.tsx` 595, `checkout.js` 527, `datastore.js` 437, `verifactu/service.js` 422, `ProductModal.tsx` 416 — single-responsibility violations that raise regression risk for Phase 3 features (variants, exchange).
  - [Low] `backend/src/lib/` mixes pure logic (pricing, qty) with infrastructure (mailer, escposUsb, sync) — no layering convention documented.
  - [Low] Settings page imports 11 tab components directly; no lazy loading — bundle weight on low-end devices (Phase 2 performance).
- **Root Cause:** Feature accretion in a single-maintainer upstream.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Line counts + structure reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Architecture is fundamentally modular; a few oversized files need care, not rewrite.

### Point 5: Incomplete / TODO / stub implementations

- **Review:** Grep for TODO/FIXME/XXX/HACK across all source; stub scan.
- **Current Status:** Zero TODO/FIXME/HACK markers in source — unusually clean. Known incompleteness is documented in comments instead (e.g. `lib/stores.js` header: outbound WooCommerce/Shopify calls "have NOT been run against a live store").
- **Issues Found:**
  - [Medium] `lib/stores.js` store integrations are explicitly untested against live stores — must not be enabled for the shop without staging tests.
  - [Low] `frontend/CLAUDE.md` 11-byte stub; `docs/ROADMAP.md` describes upstream plans, not NFS-POS.
  - [Low] No NFS-layer tests exist (backend test suite has no nfs/codes test) — the newest code is the least covered.
- **Root Cause:** Upstream documents gaps in prose; NFS layer shipped without tests.
- **Corrections Applied:** None — read-only phase; NFS tests scheduled Phase 2.
- **Files Modified:** None.
- **Testing:** Grep scans (0 markers found).
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** No hidden stubs; documented-but-untested integrations are the risk.

### Point 6: NFS layer code quality (nfs.js, nfsLabel.js, codes UI)

- **Review:** Full read of `backend/src/lib/nfs.js` (52 lines), `nfsLabel.js` (74), `routes/codes.js` (70), `frontend/app/(app)/codes/page.tsx`, ProductModal NFS display, products.js integration.
- **Current Status:** Design intent is good: permanent never-reused NFS-001 codes, atomic counter increment, unique column, admin-only visibility (stripped for non-admins in products.js:17-22, codes router behind requireAuth+requireAdmin, nav item adminOnly in AppShell.tsx:66), boot-time backfill for pre-existing products.
- **Issues Found:**
  - [Critical] Un-awaited async label page (codes.js:40) — see Point 1.
  - [High] Broken EAN-13 encoder (nfsLabel.js:11-18) — see Point 1.
  - [High] `nfs.js:17-19,21` — `ensureCounter()` always uses the global `prisma` client, even when `allocateNfsCode(tx)` is called inside `backfillNfs()`'s transaction. An INSERT on a second connection while the transaction holds SQLite's write lock can hit `SQLITE_BUSY`/deadlock (busy_timeout 5s mitigates, not eliminates). It also runs an extra write query on every allocation.
  - [Medium] `nfs.js:13` PAD=3: codes pass NFS-999 into NFS-1000 fine, but codes.js string sort and any fixed-width label layout assume 3 digits.
  - [Medium] `POST /api/codes/generate` burns a permanent number with no record of who/why — gaps are by design, but no audit trail; also no rate limit beyond global.
  - [Low] Dead imports in codes.js (`path`, `formatNfs`, `clean`); `symbol` param passed to htmlLabelPage but unused inside; ZPL route comment claims barcode payload swap that the code doesn't visibly do.
  - [Low] `backfillNfs()` runs at every boot and scans `nfsCode: null` — fine at shop scale, unindexed scan at large scale.
- **Root Cause:** Fast feature addition without tests or review pass.
- **Corrections Applied:** None — read-only phase; fix scheduled Phase 2 first batch + tests.
- **Files Modified:** None.
- **Testing:** Full code reading. Runtime behaviour NOT TESTED.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Concept and access control are right; implementation needs a fix-and-test pass before shop reliance.

### Point 7: Error handling patterns

- **Review:** server.js error middleware, route async patterns, lib error types.
- **Current Status:** Express 5 (async rejections forwarded automatically), central 500 handler returning generic JSON, `httpError` helper with status codes, fire-and-forget side effects (webhooks/email/print) isolated so they can't fail a sale. 51 catch blocks in backend/frontend lib.
- **Issues Found:**
  - [Medium] Central handler logs full error objects (`console.error(err)`) — stack traces and possibly request data into container logs; no log rotation/level control.
  - [Low] Several silent `catch {}` (updater, UpdateBanner localStorage, secretBox decrypt) — mostly justified, but decrypt failure is indistinguishable from "not configured" in UI.
  - [Low] No request-id/correlation logging — debugging a shop issue from logs will be hard.
- **Root Cause:** Single-till appliance assumptions.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Error handling is disciplined; observability is minimal.

### Point 8: TypeScript strictness

- **Review:** `frontend/tsconfig.json`, `any`/ts-ignore grep.
- **Current Status:** `strict: true`, `isolatedModules`, bundler module resolution, path alias `@/*`. Zero `: any`, `as any`, `@ts-ignore`, `@ts-expect-error` in app/components/lib/hooks. ESLint disables are limited to img-element and exhaustive-deps (11 occurrences).
- **Issues Found:**
  - [Medium] `skipLibCheck: true` and `allowJs: true` weaken checking; `test/` excluded from tsconfig so frontend tests aren't type-checked.
  - [Low] `target: ES2017` with `lib: esnext` — inconsistent; Next transpiles anyway.
  - [Low] Backend is plain JS with no type checking (no JSDoc/checkJs) — the money-handling code has the weakest static safety.
- **Root Cause:** Next.js defaults; backend predates TS adoption.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Config reading + grep.
- **Test Results:** Partially Verified (typecheck NOT run — Phase 2).
- **Remaining Issues:** All above.
- **Final Assessment:** Frontend typing is genuinely strict; backend relies on tests instead.

---

## Report totals

- Points: 8
- Issues: 16 (Critical 1, High 3, Medium 7, Low 5)
- Files modified: 0 (read-only phase)
- Tests run: 0 (by design — Phase 2)
