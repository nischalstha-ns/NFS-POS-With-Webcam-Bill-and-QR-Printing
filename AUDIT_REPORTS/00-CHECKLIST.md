# NFS-POS Audit — Master Checklist

Persistent progress tracker. Update after every point. Reports live in this folder (`AUDIT_REPORTS/`).

**Project:** NFS-POS-With-Webcam-Bill-and-QR-Printing (NodeDR POS, AGPL-3.0, + NFS layer)
**Phase 1 completed:** 2026-12-25 (read-only; no code executed)
**Phase 1 totals:** 36 points, 53 issues (Critical 1, High 5, Medium 23, Low 24), 0 files modified, 0 tests run.

---

## Phase 1 — Understand first (read-only) ✅ DONE

### A. Project structure → `01-project-structure.md` (8 points, 14 issues)
- [x] 1. Directory architecture
- [x] 2. Frontend structure
- [x] 3. Backend structure
- [x] 4. Dependencies (frontend + backend)
- [x] 5. Unused / duplicate / missing files
- [x] 6. Module relationships and imports
- [x] 7. Configuration and environment files
- [x] 8. Packaging / CasaOS / updater / scripts

### B. Code quality → `02-code-quality.md` (8 points, 16 issues)
- [x] 1. Syntax and logic error scan — **Critical: un-awaited async label page (codes.js:40)**
- [x] 2. Naming and formatting consistency
- [x] 3. Duplicated code
- [x] 4. Modularity / SOLID assessment
- [x] 5. Incomplete / TODO / stub implementations
- [x] 6. NFS layer code quality (nfs.js, nfsLabel.js, codes UI)
- [x] 7. Error handling patterns
- [x] 8. TypeScript strictness

### C. Security → `03-security.md` (9 points, 15 issues)
- [x] 1. SQL injection — pass by inspection
- [x] 2. XSS — no sink; CSP missing
- [x] 3. CSRF posture — SameSite=Lax only
- [x] 4. Authentication and authorization — first-boot window
- [x] 5. API security — webhook SSRF guard missing
- [x] 6. Sensitive data exposure — **High: shared UPDATER_TOKEN committed in public compose files**
- [x] 7. File upload validation
- [x] 8. Dependency vulnerabilities — PARTIALLY VERIFIED (no npm audit yet)
- [x] 9. Docker / compose security — root users, docker.sock updater

### D. Offline verification → `04-offline-check.md` (11 points, 8 issues)
- [x] 1. Core POS workflows offline
- [x] 2. Frontend assets / fonts / CDN / analytics
- [x] 3. Update checks — automatic, points at upstream (must repoint)
- [x] 4. Email and scheduled reports
- [x] 5. Payments / terminals / UPI / WhatsApp
- [x] 6. Product lookup and FX rates
- [x] 7. Sync / hub / webhooks / store integrations
- [x] 8. VERI*FACTU (Spain) — dead subsystem
- [x] 9. Cloudflare tunnel and Caddy profiles
- [x] 10. Install and build-time network needs
- [x] 11. Verdict matrix — core offline YES, absolute claim NO until update check fixed; runtime proof NOT TESTED

---

## Phase 2 — Make it run and prove it ✅ DONE (2026-12-25, owner approved execution)

Reports: `05-build-and-tests.md`, `06-critical-high-fixes.md`, `07-functionality.md`, `08-performance.md`.
Note: report numbering shifted vs original plan (05 build/tests, 06 fixes, 07 functionality+offline, 08 performance); Phase 3 feature reports start at 09.

- [x] Install dependencies (frontend clean; backend via documented workaround — Prisma engine download reset by VM proxy, curl fallback)
- [x] Build frontend (was FAILING: duplicate ScanBarcode import — fixed) + backend boot; 24 routes
- [x] Lint + typecheck (lint was CRASHING on TypeScript 7 — pinned TS 5.9.3; now runs, 9 upstream react-hooks errors + 5 warnings remain documented)
- [x] Run existing tests: backend 107/109 (1 env-only desktop-loopback failure in VM; update test fixed after token change, subset 11/11), frontend 38/38, typecheck pass
- [ ] `npm audit` both sides — NOT TESTED (VM proxy blocks audit endpoint; run on owner machine/CI)
- [x] Fix Phase 1 Critical/High: label-page await ✅, EAN-13 encoder rewritten to spec ✅, ensureCounter transaction ✅, updater token fail-closed per-install ✅, version skew aligned 1.7.0 + update check opt-in ✅
- [x] Extra fixes found by running it: cashier purchasePrice leak (High), codes-page type error, SQLite pragma chain aborting (busy_timeout never applied)
- [x] Add NFS-layer tests (`backend/test/nfs.test.js`, 5 tests: EAN vectors, label HTML, admin-only, cost hiding, backfill idempotence)
- [x] Functionality audit over HTTP: auth/roles, products+NFS, stock, checkout math, returns, customers/dues, search/scan, codes/labels, API keys — 35/35 checks pass
- [x] Offline runtime proof: network-namespace run, external blocked, core flows + frontend all work; update check makes no call by default
- [x] Performance basics: boot ≈2.2s w/ migrate, API 11–69ms, static bundle 2.8MB; 2GB hardware NOT TESTED
- [ ] UI click-testing / webcam / physical printing — NOT TESTED (no browser/printer here; owner device)

## Phase 3 — Owner's 8 features ⏳ PENDING (dependency order)

- [ ] 9. Rebrand NodeDR → NFS-POS (name, logo, images, install scripts, update channel; AGPL notices stay)
- [ ] 10. Nepali language option (locale file + language option wiring)
- [ ] 11. Size/color variants — product entry + selling (cloth size, color, custom options, optional)
- [ ] 12. Dynamic sidebar barcode/QR — unique NFS-00x each time, admin panel only
- [ ] 13. Exchange feature highlighted in POS checkout sidebar
- [ ] 14. Global search — every word and section, not only sidebar
- [ ] 15. Low-end support — 2 GB RAM / dual-core tuning (Windows, Linux, app); resource limits, bundle trimming
- [ ] 16. `.bat` launcher — OS detection, opens panel directly
- [ ] Hardening carried from Phase 1: CSP headers, Origin-check CSRF defence, webhook SSRF guard, non-root containers, root `.gitignore` + `.env.example`, VERI*FACTU removal decision
- [ ] Individual report per feature → `09-features.md` (or one file per feature)

## Phase 4 — Final proof ⏳ PENDING

- [ ] 17. Full regression: rebuild + all tests after Phase 2/3 changes
- [ ] 18. Documentation audit (README, install, config) for NFS-POS
- [ ] `FINAL_AUDIT_REPORT.md`: totals, fixed/remaining, security + performance results, build/test summary, verified vs not-tested features with reasons, known limitations, final quality assessment
- [ ] Push to GitHub only with owner approval

---

## Known NOT TESTED items (carried forward)

- Everything runtime: build, tests, offline behaviour, webcam scanning, bill/label printing, USB printer, 2 GB hardware performance — Phase 2/3 + owner's shop hardware.
- Dependency vulnerabilities by tooling (`npm audit`) — Phase 2.
- WooCommerce/Shopify live-store integrations — explicitly untested upstream; staging required before any use.
