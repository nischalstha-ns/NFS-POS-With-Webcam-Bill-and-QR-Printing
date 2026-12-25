# Phase 1 Audit — 01 Project Structure

- **Project:** NFS-POS-With-Webcam-Bill-and-QR-Printing (NodeDR POS by Raktim Ranjit, AGPL-3.0, + NFS layer)
- **Method:** Read-only inspection only. No code was run, installed, built, or tested in Phase 1.
- **Files in repo:** 360 (121 JS, 75 TSX, 45 TS, 21 SQL migrations, 21 PNG, 20 MD, 9 JSON, 6 SH, 3 YML, 3 PS1, rest misc). Source LOC (backend/src + frontend app/components/lib/hooks + updater): ~25,478 lines.
- **Issues in this report:** 14 (Critical 0, High 1, Medium 6, Low 7)

---

### Point 1: Directory architecture

- **Review:** Root layout and top-level folders.
- **Current Status:** Clean monorepo split: `frontend/` (Next.js), `backend/` (Express+Prisma), `updater/` (Docker-socket sidecar), `casaos/`, `packaging/` (deb/tray/windows-store), `scripts/`, `docs/`, `prompts/`. Root holds compose, Caddyfile, install.sh, licence/community files. No workspace tooling (no root package.json) — each app is independent, which suits Docker builds.
- **Issues Found:**
  - [Medium] No root `.gitignore` and no `.github/` directory, yet `docker-compose.yml` comments reference a CI workflow (`docker-publish.yml`) that is not in this repo — image publishing pipeline is missing/absent from the clone.
  - [Low] No root `.env.example`, although compose comments tell the user to copy one (see Point 7).
  - [Low] Branding is entirely upstream ("NodeDR POS", author Raktim Ranjit in both package.json files, ghcr.io/raktim94 images) — rebrand is Phase 3, but structure currently presents as a copy, not a fork.
- **Root Cause:** Repo was uploaded whole in one commit rather than forked; CI and root dotfiles from upstream were not carried over.
- **Corrections Applied:** None — read-only phase; fix scheduled for Phase 3 (rebrand) / Phase 2 (CI decision).
- **Files Modified:** None (report only).
- **Testing:** Directory listing + file counts by reading.
- **Test Results:** Partially Verified (structure read; build behaviour NOT TESTED).
- **Remaining Issues:** All above.
- **Final Assessment:** Architecture is sound and understandable; repo hygiene files are incomplete.

### Point 2: Frontend structure

- **Review:** `frontend/app`, `components`, `hooks`, `lib`, `public`, `test`.
- **Current Status:** Next.js App Router. Route groups: `(app)` with 13 sections (dashboard, pos, inventory, customers, sales, orders, purchasing, reports, warranty, team, codes, branches, settings with 11 tab components), plus login, onboarding, display, me/[token] portal. 43 components, 14 hooks, 24 lib modules, locales en/es (1,428 lines each). `public/` holds PWA manifest, service worker, logo.
- **Issues Found:**
  - [Medium] `frontend/app/(app)/pos/page.tsx` is 895 lines and `settings/page.tsx` 595 lines — god-pages that will be hard to extend safely (exchange feature, variants will land here).
  - [Low] `frontend/CLAUDE.md` is 11 bytes (stub) next to a real `AGENTS.md` — dead file.
  - [Low] Settings tabs live inside `app/(app)/settings/` while other components live in `components/` — inconsistent placement.
- **Root Cause:** Organic growth of upstream app; POS screen accumulated features.
- **Corrections Applied:** None — read-only phase; refactor only if Phase 3 features require it.
- **Files Modified:** None.
- **Testing:** File listing + line counts.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Well organised overall; POS page size is the main structural risk.

### Point 3: Backend structure

- **Review:** `backend/src` (routes/lib/middleware/mcp/desktop), `prisma/`, `test/`.
- **Current Status:** Express 5, CommonJS. 25 route modules, ~50 lib modules, 2 middleware, MCP server (http+stdio+tools), desktop edition support (datastore/migrate/watchdog/entry). Prisma schema 631 lines, 32 models, 21 migrations (latest `20261222000000_nfs_codes`). 15 backend test files.
- **Issues Found:**
  - [Medium] Spain VERI*FACTU subsystem (`lib/verifactu/` 4 files + route + settings tab + migration + 3 test files) is dead weight for a Nepal shop — extra attack surface and maintenance.
  - [Low] `backend/data/` contains only `.gitkeep`; runtime data (DB, JWT secret, images) mixes into the same folder — backup scope must include it (documented in compose, easy to miss).
  - [Low] Two label systems coexist: upstream `lib/labels.js` (ZPL/EPL) and NFS `lib/nfsLabel.js` (HTML) — overlapping responsibility.
- **Root Cause:** Upstream targets multiple countries/editions (Docker, CasaOS, Windows Store, Spain tax).
- **Corrections Applied:** None — read-only phase; VERI*FACTU removal/disable decision in Phase 3.
- **Files Modified:** None.
- **Testing:** File listing, schema/migration reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Modular and navigable; country-specific bloat is the main issue.

### Point 4: Dependencies (frontend + backend)

- **Review:** Both package.json manifests; import usage spot-checked by grep.
- **Current Status:** Frontend: Next 16.5.3, React 19.3.1, Tailwind 4, TanStack Query 5, ZXing (camera scan), jsbarcode, qrcode, recharts, zod 4, react-hook-form. Backend: Express 5.3, Prisma 7.10, better-sqlite3 13, bcryptjs 3, jsonwebtoken 9, helmet 8, multer 2.5, nodemailer 10, pdfkit, usb, MCP SDK. Both use `overrides` to force patched transitive versions — good practice. Lockfiles present both sides.
- **Issues Found:**
  - [High] Version skew: frontend `version: 0.1.0` vs backend `1.7.0` vs CasaOS pinned `1.7.0`; update checker reads backend version from GitHub — frontend version is meaningless and will confuse NFS-POS releases.
  - [Medium] Very new majors across the board (Next 16, React 19, Prisma 7, Express 5, zod 4, TypeScript 7) — fine today, but upgrades will be frequent; no Dependabot/CI in repo to catch advisories.
  - [Low] `usb` native module + `better-sqlite3` make installs platform-sensitive (relevant to 2 GB/low-end and Windows goals).
  - [Low] No `engines` field in either manifest — Node version requirement (24, per Dockerfiles) is only implied.
- **Root Cause:** Upstream release process versions the backend only; fork copy lost automation.
- **Corrections Applied:** None — read-only phase; versioning fix in Phase 3 rebrand.
- **Files Modified:** None.
- **Testing:** Manifest reading; grep confirmed every declared dependency is imported somewhere (csv-parse/read-excel-file via subpath imports in bulkImport/masters).
- **Test Results:** Partially Verified (no install/audit run — Phase 2).
- **Remaining Issues:** All above.
- **Final Assessment:** Modern, lean dependency set; release/version hygiene needs work.

### Point 5: Unused, duplicate, and missing files

- **Review:** Whole tree for dead/duplicate/missing items.
- **Current Status:** No obvious dead source files; every route/lib module is wired in `server.js` or imported. Tests exist for backend (15 files), frontend (4), tray (1).
- **Issues Found:**
  - [Medium] Missing: root `.gitignore`, root `.env.example`, `.github/` CI, `LICENSE` notices are present but no `NOTICE`/attribution file for the NFS layer changes (AGPL §5 modified-version notice).
  - [Low] Duplicate branding assets: four different logo/icon PNGs (`docs/logo.png` 2.1 MB, `frontend/public/logo.png`, `casaos/icon.png`, `frontend/app/icon.png`) plus 1.1 MB CasaOS screenshots and 4.4 MB docs — repo weight for low-end cloning.
  - [Low] `frontend/public/.gitkeep` and `backend/data/.gitkeep` are the only placeholder files — harmless.
  - [Low] README.md is 69 KB upstream marketing; TUTORIAL/CONTRIBUTING/CODE_OF_CONDUCT describe upstream project, not NFS-POS.
- **Root Cause:** Whole-tree upload without pruning or fork metadata.
- **Corrections Applied:** None — read-only phase; pruning/rebrand in Phase 3.
- **Files Modified:** None.
- **Testing:** Listings, checksums (all four logos differ), size scan.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** No dead code of consequence; missing repo-hygiene files are the gap.

### Point 6: Module relationships and imports

- **Review:** Entry wiring (`backend/src/server.js`, `frontend/app/layout.tsx`, providers), NFS-layer imports, spot-checks.
- **Current Status:** Backend mounts 27 route groups + MCP; frontend proxies `/api/*` and `/mcp` server-side via Next rewrites (`next.config.ts`), so browser is same-origin. NFS layer: `routes/codes.js` → `lib/nfs.js` + `lib/nfsLabel.js` + `lib/labels.js`; `routes/products.js` allocates NFS codes and strips them for non-admins; `server.js` runs `backfillNfs()` at boot.
- **Issues Found:**
  - [Medium] `backend/src/routes/codes.js:2,5,7` imports `path`, `formatNfs`, and `clean` but never uses them — dead imports signal unreviewed code (see 02-code-quality Point 6 for functional bugs in the same file).
  - [Low] Circular-import risk pattern: `lib/webhooks.js` lazily `require('./stores')` inside a function — works, but indicates tangled lib graph.
  - [Low] Frontend `lib/types.ts` (274 lines) hand-mirrors backend models — drift risk (already carries `nfsCode`); no shared schema generation.
- **Root Cause:** NFS layer added quickly on top of upstream; no lint gate in repo to catch dead imports.
- **Corrections Applied:** None — read-only phase; fix scheduled Phase 2/3.
- **Files Modified:** None.
- **Testing:** Import grep + entry-file reading. Full broken-import verification needs a build — NOT TESTED.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Wiring is coherent; NFS layer needs a cleanup pass.

### Point 7: Configuration and environment files

- **Review:** `docker-compose.yml`, `Caddyfile`, `.env.example` files, `next.config.ts`, `prisma.config.js`, eslint/postcss configs.
- **Current Status:** Compose defines backend (internal only, `expose 4000`), frontend (`${HOST_PORT:-1994}:3000`), updater (Docker socket), optional Caddy HTTPS profile, optional cloudflared profiles. Env examples exist for backend/frontend local dev. Prisma 7 config reads `DATABASE_URL` with local default.
- **Issues Found:**
  - [Medium] Compose comments instruct copying a root `.env.example` that does not exist; root `.env` vars actually used (`FRONTEND_ORIGIN`, `COOKIE_SECURE`, `PUBLIC_BASE_URL`, `HOST_PORT`, `HTTPS_PORT`, `CLOUDFLARE_TUNNEL_TOKEN`, `TRUST_PROXY_HOPS`, VERI*FACTU_*) are documented only inside compose comments.
  - [Medium] 24 distinct `process.env.*` vars across code; examples cover only ~7. Desktop/updater vars (`NODEDR_*`, `UPDATE_*`, `MANAGE_FIREWALL`, `DOCKER_SOCKET`…) are undocumented in examples.
  - [Low] `COOKIE_SECURE` defaults false and `FRONTEND_ORIGIN` defaults `http://localhost:1994` — correct for LAN, but a VPS deploy that forgets `.env` silently runs insecure cookies (see 03-security).
  - [Low] Caddyfile uses `tls internal` on-demand — fine for LAN camera access; cert warning click-through is a usability footgun, documented in comments.
- **Root Cause:** Configuration grew across editions; examples lagged.
- **Corrections Applied:** None — read-only phase; root `.env.example` in Phase 3.
- **Files Modified:** None.
- **Testing:** Config reading + env-var grep.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Compose is unusually well commented; env documentation is incomplete.

### Point 8: Packaging, CasaOS, updater, scripts

- **Review:** `packaging/` (deb, tray, windows-store), `casaos/`, `updater/`, `scripts/`, `install.sh`.
- **Current Status:** Multiple install paths: Docker Compose, CasaOS app (pinned images 1.7.0), Debian package + systemd, Windows Store MSIX + tray app, quickstart scripts (sh/ps1) that install Docker/git and clone upstream. Updater sidecar swaps container image tags via Docker socket with rollback.
- **Issues Found:**
  - [Medium] Install scripts point at upstream (`github.com/Raktim94/nodedr-pos`, `pos.nodedr.com`, ghcr.io/raktim94 images) — running them installs NodeDR POS, not NFS-POS, and the in-app updater would overwrite NFS changes with upstream images.
  - [Medium] No `.bat` launcher exists yet (Phase 3 objective); Windows path assumes Store/MSIX or WSL2 quickstart — heavy for a 2 GB shop PC.
  - [Low] CasaOS compose duplicates the root compose (234 vs 194 lines) — two files to keep in sync; already diverged in env handling.
  - [Low] `packaging/deb/test.sh` exists but no CI runs it.
- **Root Cause:** Upstream distribution channels copied as-is.
- **Corrections Applied:** None — read-only phase; repoint/disable upstream channels in Phase 3 rebrand.
- **Files Modified:** None.
- **Testing:** Script/compose reading only; nothing executed.
- **Test Results:** Not Tested (runtime), Partially Verified (content).
- **Remaining Issues:** All above.
- **Final Assessment:** Rich packaging, but every channel currently delivers the upstream product — must be repointed before shop use.

---

## Report totals

- Points: 8
- Issues: 14 (Critical 0, High 1, Medium 6, Low 7)
- Files modified: 0 (read-only phase)
- Tests run: 0 (by design — Phase 2)
