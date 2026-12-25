# Phase 3 · Point 17: Full regression

### Point 17: Phase 3 regression (all 8 features together)

- **Review:** Full backend test suite, frontend tests, frontend production build, typecheck, lint, locale parity — after points 09–16.
- **Current Status:** Done. No regressions introduced.
- **Issues Found:**
  1. (Known, pre-existing) 1 backend failure: `backend: loopback only, echoes the instance nonce…` — fails only in this VM (desktop loopback vs fake-IP intercept), documented since Phase 2; not related to Phase 3 changes.
  2. (Known, pre-existing) Frontend lint: 9 errors / 5 warnings, all upstream react-hooks findings in files Phase 3 did not add (branches, codes, orders, pos, settings, display, UpdateBanner) — same count as Phase 2.
- **Root Cause:** Environment/upstream, per above.
- **Corrections Applied:** None needed for regression; Phase 3 feature tests added: variants (2), sidebar-qr (1), exchange (1), search (1).
- **Files Modified:** None in this point (verification only).
- **Testing:**
  - Backend: `npm test` — **113/114 pass** (Phase 2 baseline 107/109 → +5 new Phase 3 tests, all passing; the 1 failure is the pre-existing VM-only loopback test).
  - Frontend: `npm test` — **38/38 pass** (unchanged).
  - Frontend: `npm run build` — **pass**, 24 routes, new NFS-POS icon/apple-icon routes generated.
  - Typecheck `npx tsc --noEmit` — clean. Locale parity — en/ne/es **1393 keys each**, 0 placeholder mismatches.
- **Test Results:** Pass with the two pre-existing exceptions above.
- **Remaining Issues / NOT TESTED (owner checks, collected):** webcam scanning, label/receipt printing, .bat on Windows, Docker Compose runtime, real 2 GB hardware, Nepali visual layout, sidebar QR + exchange + search visual checks. Each feature report (09–16) carries its exact owner steps.
- **Final Assessment:** Phase 3 complete: rebrand, Nepali, variants, admin sidebar QR, exchange, global search, low-end profile, .bat/start.sh launchers — implemented, tested where testable here, honestly marked where not. Nothing pushed to GitHub; push only on Nischal's approval.
