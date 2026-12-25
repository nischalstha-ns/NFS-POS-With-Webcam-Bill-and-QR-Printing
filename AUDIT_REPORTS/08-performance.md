# Phase 2 — Performance Basics

VM: 4 vCPU, shared host. Numbers are indicative, not shop-hardware proof. 2 GB RAM / dual-core target is Phase 3 feature 15; hardware verification NOT TESTED.

### Point 1: Backend boot time
- **Review:** Time from spawn to `/api/health` OK (incl. migrate deploy in harness).
- **Current Status:** ≈2.2s in functionality harness (migrate + boot + poll). Server alone boots in well under that once DB exists.
- **Issues Found:** None.
- **Root Cause:** n/a.
- **Corrections Applied:** Pragma fix removes boot warning path (06/8).
- **Files Modified:** `backend/src/lib/prisma.js`.
- **Testing:** Timed harness runs (2,195–2,324ms).
- **Test Results:** Pass (indicative).
- **Remaining Issues:** Cold boot on 2 GB device NOT TESTED.
- **Final Assessment:** Acceptable.

### Point 2: API response timings
- **Review:** Single-request timings during functionality exercise.
- **Current Status:** Create product 15–16ms, search 11–13ms, checkout 46–69ms, label render 29–36ms (includes QR generation).
- **Issues Found:** None at this scale (tiny dataset).
- **Root Cause:** n/a.
- **Corrections Applied:** None.
- **Files Modified:** None.
- **Testing:** Timed HTTP calls, two runs.
- **Test Results:** Pass (indicative).
- **Remaining Issues:** Timings with thousands of products/invoices NOT TESTED; product list caps at 2,000 default / 5,000 max.
- **Final Assessment:** Fast for a single till.

### Point 3: Frontend bundle size
- **Review:** `.next/static` after production build.
- **Current Status:** 2.8 MB total static; largest chunks ≈482 KB, 422 KB, 229 KB (uncompressed). Build ~49s on this VM.
- **Issues Found:** [Medium for low-end] Largest chunks likely include charts/scanner libraries; first load on a weak device/network will be noticeable but assets are served locally (LAN/localhost), so no internet cost.
- **Root Cause:** Rich SPA (recharts, ZXing) bundled per route.
- **Corrections Applied:** None in Phase 2.
- **Files Modified:** None.
- **Testing:** `du`/`ls` on build output; external-URL scan of chunks (only doc/branding links, no runtime CDN).
- **Test Results:** Partially Verified.
- **Remaining Issues:** Route-level code-splitting review + lazy-load scanner/charts in Phase 3 low-end work.
- **Final Assessment:** Acceptable for LAN; trim in Phase 3.

### Point 4: Database query patterns (hot routes)
- **Review:** Products list/search, invoices list/summary/analytics by reading code.
- **Current Status:** Products: single `findMany` with `contains` OR + take/skip cap. Invoices list: `findMany` take 300. Summary: loads today's invoices into memory to sum (plus aggregate for all-time). Analytics: bounded 14-day window.
- **Issues Found:** [Low] Summary sums in JS instead of SQL aggregate — fine for one shop's daily volume, wasteful at scale. `contains` search is unindexed substring scan — fine at catalogue scale (thousands), slow at 100k+.
- **Root Cause:** Simplicity-first upstream choices.
- **Corrections Applied:** None (not Phase 2 scope; no measured problem).
- **Files Modified:** None.
- **Testing:** Code reading; timings in Point 2.
- **Test Results:** Partially Verified.
- **Remaining Issues:** Revisit if catalogue grows; global search (Phase 3) should use indexed fields/FTS.
- **Final Assessment:** No N+1 patterns found in hot routes; acceptable.

### Point 5: Resource use / low-end readiness
- **Review:** Memory/CPU behaviour, container limits.
- **Current Status:** Backend is a single Node process + SQLite (WAL); frontend is Next standalone. No resource limits in compose. VM had ~8 GB; no constrained run attempted.
- **Issues Found:** [Medium] No compose memory limits; Next frontend is the heavy part for 2 GB devices.
- **Root Cause:** Upstream targets normal shop PCs.
- **Corrections Applied:** None in Phase 2.
- **Files Modified:** None.
- **Testing:** None under constraint.
- **Test Results:** NOT TESTED on 2 GB / dual-core hardware.
- **Remaining Issues:** Phase 3 feature 15: limits, bundle trimming, and owner-device verification checklist.
- **Final Assessment:** Open, scheduled Phase 3.
