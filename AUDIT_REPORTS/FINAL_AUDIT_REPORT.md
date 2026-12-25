# NFS-POS — Final Audit Report

**Project:** NFS-POS-With-Webcam-Bill-and-QR-Printing — NodeDR POS by
Raktim Ranjit (AGPL-3.0) + NFS layer for Nischal Fancy Store.
**Audit:** 2026-12-25, Phases 1–4. Reports 01–20 in this folder;
00-CHECKLIST.md is the index. Phase 2 pushed to GitHub as `aa82dc0`;
Phase 3+4 changes are local, listed in `PUSH_MANIFEST.txt`, awaiting push.

## Totals
- **Audit points:** 88 point-reports across 20 report files.
- **Files inspected:** 360 tracked files (~25.5k source LOC).
- **Issues discovered:** 53 in Phase 1 (Critical 1, High 5, Medium 23,
  Low 24) + 3 more found by running it in Phase 2 (frontend build failure,
  lint crash, cashier purchasePrice leak — High).
- **Issues fixed:** Critical 1/1, High 6/6, plus build/lint, plus Phase 4
  quick-fix batch (root .gitignore, dead imports, NFS numeric sort, copies
  clamp, escapeHtml dedupe, engines, NOTICE.md, register rate limit) and
  documentation corrections. All fixes regression-tested.
- **Issues remaining:** Documented deferrals only — see
  19-remaining-issues.md (CSP, CSRF tokens, webhook SSRF, Float money,
  god-files, VERI*FACTU removal, root containers, CI/Dependabot,
  `npm audit` unrun). None block shop deployment with the steps below.
- **Files created/modified:** 149 files in the push manifest vs the
  original commit (104 modified, 45 new incl. 23 audit reports, launchers,
  low-end compose, Nepali locale, variants/search modules, 2 migrations,
  5 test files, .gitignore, NOTICE.md). No files deleted.

## Security results
Strong base (parameterised SQL, bcrypt, rate limits, hashed scoped API
keys, encrypted secrets at rest, admin-only NFS codes end-to-end).
Fixed during audit: hardcoded shared updater token → per-install,
fail-closed; update check phone-home → opt-in, off by default; cashier
could see purchasePrice via NFS serializer → hidden; first-boot register
rate-limited; root .gitignore prevents committing `.env`/shop data.
Secret scan of all 149 manifest files: clean (no keys/tokens; the old
updater token value remains in old git history and must be treated as
public forever — never reuse it).
Still open: CSP, CSRF token defence, webhook SSRF blocklist, root
containers, `npm audit` (run on owner machine/CI).

## Performance results
Backend boot ≈2.2 s incl. migrations; API responses 11–69 ms; frontend
static bundle 2.8 MB (largest chunk ~482 KB); no N+1 in hot routes.
Low-end profile caps the stack at ~770 MB; backend RSS measured
217 MB boot → 257 MB under load. Real 2 GB/dual-core hardware NOT TESTED.

## Build & testing summary
- Frontend build: **passes** (was failing as committed).
- Typecheck: clean. Lint: 9 errors/5 warnings, all pre-existing upstream.
- Backend tests: **113/114** (1 failure is VM fake-IP intercept in the
  desktop loopback test; pre-existing, environmental).
- Frontend tests: **38/38**.
- Functionality: 35/35 HTTP checks (Phase 2) + 15/15 smoke (Phase 4).
- Offline: **proven** in blocked-network namespace (Phase 2); core POS
  needs no internet; install/update need it once.
- `npm audit`, Docker Compose runtime: NOT TESTED (VM limits).

## Features verified
Auth/roles, products + permanent NFS-001 codes, size/color/custom
variants with per-variant stock, stock adjust/oversell protection,
checkout math (tax-inclusive, dues), returns + exchange settlement,
customers/dues, global search (multi-word, cashier-safe), admin-only
dynamic sidebar NFS QR with reserved codes, QR/barcode label page +
ZPL/EPL, API keys, Nepali locale key parity (1393 keys en/es/ne),
rebrand to NFS-POS, low-end compose profile, `start.sh` launcher logic.

## NOT TESTED — owner checks on real hardware
1. Webcam barcode/QR scanning (till + phone-over-LAN HTTPS).
2. Label + receipt printing on the shop printer (incl. EAN-13 scan-back).
3. `NFS-POS.bat` on Windows with Docker Desktop.
4. Docker Compose runtime end-to-end on the shop PC.
5. Real 2 GB RAM / dual-core device performance.
6. Visual checks: Nepali layout, sidebar QR, exchange card, search UI.
7. `npm audit` on owner machine; backend suite re-run (expect 114/114).
8. Retake docs/screenshots from the NFS-POS UI.

## Known limitations
Variants not in bulk import / purchase-order receiving / external API;
search is substring, not fuzzy; no-receipt exchange not implemented;
CasaOS/Store channels still install upstream NodeDR (documented);
money stored as Float (round2-mitigated); Spain VERI*FACTU subsystem
present but unused; eSewa/Khalti not integrated.

## Final quality assessment
Upstream NodeDR POS is mature, well-tested code; the NFS layer was the
weak spot and is now fixed, tested, and documented. The system is fit
for shop deployment on the owner's hardware once the NOT TESTED checks
above pass. Audit objective met: every point reported, every Critical/
High fixed and verified, remaining items honestly documented.

## Recommended next steps for shop deployment
1. Push Phase 3+4 (manifest ready), enable Dependabot in GitHub settings.
2. On the shop PC: install Docker Desktop, clone, set a unique
   `UPDATER_TOKEN` in `.env` (`openssl rand -hex 32`), run `NFS-POS.bat`
   (low-end profile auto-applies at ≤3 GB RAM).
3. Create the admin account immediately on first launch (closes the
   first-boot window), then add cashier accounts.
4. Run the hardware checks list above; print and scan-back one label.
5. Backup routine: copy the Docker data volume (or `backend/data/`)
   daily to a second disk/USB; test one restore.
6. Keep the panel on LAN only; if remote access is ever needed, use the
   Caddy HTTPS profile with `COOKIE_SECURE=true`, never plain HTTP.
