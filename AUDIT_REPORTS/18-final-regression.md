# Phase 4 — Final Regression (2026-12-25)

Environment: VM, Node v24.22.1. No Docker/Windows/hardware. `npm ci`/`npm audit`
blocked by VM proxy (known since Phase 2).

### Point 1: Backend full test suite
- **Review:** `cd backend && npm test` (node --test, all test files).
- **Current Status:** 114 tests.
- **Issues Found:** 1 failure: `desktop.process.test.js` "loopback only" —
  assertion "must not be reachable on 198.19.0.2". The VM's fake-IP DNS
  intercept answers on that address, so the desktop backend appears
  reachable off-loopback inside this VM only.
- **Root Cause:** VM network intercept, not project code. Same single
  failure in Phase 2 (107/109) and Phase 3 (113/114) runs; pre-existing.
- **Corrections Applied:** None (environmental; documented).
- **Files Modified:** None.
- **Testing:** Full suite run twice in Phase 4, identical result.
- **Test Results:** Partially Verified — **113/114 pass**; 1 environmental failure.
- **Remaining Issues:** Re-run on owner machine/CI to confirm 114/114.
- **Final Assessment:** No regression vs Phase 3.

### Point 2: Frontend tests
- **Review:** `cd frontend && npm test`.
- **Current Status:** 38 tests.
- **Issues Found:** None.
- **Root Cause:** —
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** Full run.
- **Test Results:** Pass — **38/38**.
- **Remaining Issues:** None.
- **Final Assessment:** Complete.

### Point 3: Frontend production build + typecheck
- **Review:** `npm run build`, `npx tsc --noEmit`.
- **Current Status:** Build passes, all routes generated; typecheck clean.
- **Issues Found:** None.
- **Root Cause:** —
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** Both commands, exit 0.
- **Test Results:** Pass.
- **Remaining Issues:** None.
- **Final Assessment:** Complete.

### Point 4: Lint
- **Review:** `cd frontend && npm run lint`.
- **Current Status:** 9 errors, 5 warnings — identical to Phase 2/3.
- **Issues Found:** All pre-existing upstream `react-hooks` findings; none in
  NFS-layer/Phase 3 files.
- **Root Cause:** Upstream code; fixing risks behaviour change for zero shop benefit.
- **Corrections Applied:** None (documented, deferred).
- **Files Modified:** None.
- **Testing:** Lint run.
- **Test Results:** Partially Verified — known, unchanged.
- **Remaining Issues:** 9/5 upstream lint findings.
- **Final Assessment:** No regression.

### Point 5: Runtime smoke on throwaway DB
- **Review:** Booted real backend (migrate deploy on temp SQLite), HTTP flows:
  health, register admin, login, create+login cashier, product with
  size/color variants + NFS code, variant sale (total math), sidebar QR
  reserve ×2 uniqueness, cashier 403 on reserve/codes, label page HTML,
  ZPL copies clamp, global search admin + cashier (cost/NFS hidden),
  codes list order.
- **Current Status:** All flows work end-to-end after Phase 4 quick fixes.
- **Issues Found:** None (first script run caught only a missing
  `confirmPassword` in the smoke script itself, not the app).
- **Root Cause:** —
- **Corrections Applied:** Phase 4 quick fixes (see 19-remaining-issues.md)
  were in place before this run.
- **Files Modified:** None by the smoke run (temp DB deleted).
- **Testing:** 15-check HTTP smoke script.
- **Test Results:** Pass — **15/15**.
- **Remaining Issues:** UI clicking/webcam/printing NOT TESTED (no browser/printer).
- **Final Assessment:** Complete for API surface.

### Point 6: Offline spot-check
- **Review:** Update check default state; outbound-call surface.
- **Current Status:** `UPDATE_CHECK_ENABLED` defaults off (Phase 2); smoke run
  made no external calls; full blocked-network proof done in Phase 2
  (07-functionality.md).
- **Issues Found:** None new.
- **Root Cause:** —
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** Config/code inspection + Phase 2 namespace proof carried forward.
- **Test Results:** Partially Verified (full namespace re-run not repeated;
  nothing in Phase 3/4 added outbound calls — search/variants/exchange are local).
- **Remaining Issues:** None.
- **Final Assessment:** Core POS remains fully offline.
