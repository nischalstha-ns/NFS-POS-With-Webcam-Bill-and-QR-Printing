# Phase 1 Audit — 03 Security

- **Method:** Read-only inspection. Auth middleware, secret handling, API-key code, public routes, upload paths, compose/Dockerfiles read in full or part; grep scans for raw SQL, XSS sinks, exec, secret patterns (values never printed — file/line/type only).
- **Overall posture:** Strong for a self-hosted POS. The findings below are mostly hardening gaps, not open doors. The one item needing prompt action is the shared updater token in the public repo.
- **Issues in this report:** 15 (Critical 0, High 1, Medium 7, Low 7)

---

### Point 1: SQL injection

- **Review:** All `$queryRaw`/`$executeRaw`/`*Unsafe` occurrences (14) in backend/src.
- **Current Status:** Parameterised tagged templates everywhere user-influenced values appear (`reports.js`, `sync.js:47`, `purchasing.js:66`, `nfs.js:18,23` — the NFS queries take no user input at all). `$queryRawUnsafe` used only for constant PRAGMAs (`lib/prisma.js:20-23`, `desktop/entry.js:7`). Everything else goes through Prisma's query builder.
- **Issues Found:**
  - [Low] `desktop/datastore.js:56` builds `VACUUM INTO '<path>'` by string interpolation with quote-escaping — path is server-generated, but it is the one hand-built SQL string; keep it that way.
- **Root Cause:** N/A — pattern is sound.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Grep + reading of every raw-query site.
- **Test Results:** Partially Verified (no dynamic testing — Phase 2).
- **Remaining Issues:** Low item above.
- **Final Assessment:** PASS by inspection. No injection path found.

### Point 2: Cross-site scripting (XSS)

- **Review:** `dangerouslySetInnerHTML`, `innerHTML`, server-generated HTML (labels, email, receipts).
- **Current Status:** Only 3 `dangerouslySetInnerHTML` uses, all static/JSON-LD (`layout.tsx:81,86`, `page.tsx:111`). NFS label page escapes all interpolated values (`nfsLabel.js:35-37,46,64-68`). Scheduler email HTML escapes shop/product names via `esc()`. React escapes by default elsewhere.
- **Issues Found:**
  - [Medium] No Content-Security-Policy anywhere: backend disables helmet CSP (`server.js` — comment claims "CSP is served by the Next.js frontend") but `next.config.ts` defines no headers and there is no middleware — the comment is wrong and no CSP exists. Any future XSS bug would be unmitigated, and the label page's inline `onclick` handlers show inline script is expected.
  - [Low] JSON-LD `JSON.stringify` injection into script tags is safe for current static data; if shop name ever enters structured data, `</script>` breakout must be escaped.
- **Root Cause:** CSP deferred and never landed; comment written aspirationally.
- **Corrections Applied:** None — read-only phase; CSP headers scheduled Phase 2/3.
- **Files Modified:** None.
- **Testing:** Grep + config reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** No XSS sink found; missing CSP is defence-in-depth debt.

### Point 3: CSRF posture

- **Review:** Cookie auth + state-changing routes; CORS config.
- **Current Status:** Session cookie: `httpOnly`, `SameSite=Lax`, `secure` behind env flag, 30-day TTL (middleware/auth.js:24-32). No CSRF tokens. CORS restricted to single `FRONTEND_ORIGIN` with credentials. Browser only talks same-origin via Next proxy, so cross-site form posts won't carry the cookie under Lax in modern browsers.
- **Issues Found:**
  - [Medium] Protection rests entirely on SameSite=Lax + same-origin proxying. If the shop ever exposes the frontend on a shared domain/subdomain or an old browser is used at the till, state-changing POSTs (sales, refunds, settings) have no token defence. Sensitive actions do require password re-confirmation, which limits worst cases.
  - [Low] `POST /api/auth/logout` is unauthenticated and CSRF-able (nuisance only).
- **Root Cause:** Deliberate simplicity for LAN appliance; documented nowhere as a decision.
- **Corrections Applied:** None — read-only phase; consider Origin-header check middleware in Phase 3 (cheap, effective).
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Acceptable for LAN-only; harden before any internet exposure.

### Point 4: Authentication and authorization

- **Review:** `middleware/auth.js`, `routes/auth.js`, permission model, public routes.
- **Current Status:** bcrypt cost 12; login rate-limited per-IP and per-account (10/15min, failures only); uniform error + dummy-hash timing defence; JWT HS256 pinned algorithm, 30d TTL, tokenVersion revocation, per-request user-active recheck; roles admin/cashier/franchisor (read-only hub) + granular permissions; password re-confirmation for staff/settings/refund actions with its own brute-force budget; registration allowed only when zero users exist; NFS codes admin-only end-to-end.
- **Issues Found:**
  - [Medium] First-boot registration window: `POST /api/auth/register` is unauthenticated until the first admin exists, with no rate limit and a count-then-create race. On a LAN, whoever reaches a fresh install first becomes admin. Mitigated by physical/LAN trust, but a setup token or localhost-only first registration would close it.
  - [Low] 30-day session on a shared till: mitigated by password re-confirmation for sensitive actions, but ordinary sales/reports stay open to anyone at the counter.
  - [Low] Password policy is length-only (zod schema in auth.js) — no complexity/breach check; acceptable with rate limiting.
- **Root Cause:** Appliance threat model (physically trusted till).
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Full reading of auth middleware + routes.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Strong auth implementation; first-boot window is the one real gap.

### Point 5: API security

- **Review:** Rate limiting, helmet, CORS, external API, MCP, webhooks, public token links.
- **Current Status:** Global 300 req/min/IP, MCP 120/min, public routes 30/min; helmet on (CSP off, see Point 2); JSON body capped 1 MB; `Cache-Control: no-store` on API; API keys are 32-byte random, SHA-256-hashed at rest, scoped (products:read, stock:write, bills:*, orders:write…); webhook signatures HMAC-SHA256 timing-safe; receipt/portal links are HMAC tokens with uniform 404s; trust-proxy handling is documented and conservative.
- **Issues Found:**
  - [Medium] Outbound webhook/store URLs are admin-supplied with no SSRF blocklist (`lib/webhooks.js` fetch, `lib/stores.js`) — an admin (or stolen admin session) can make the server call internal LAN addresses. Product-image fetching does it right (host allowlist + redirect:error, `lib/productImages.js:15,52-54`); webhooks don't.
  - [Low] Rate limiting is per-IP behind a proxy that passes client X-Forwarded-For — documented as best-effort in server.js; per-account login limit covers the critical path.
  - [Low] `/api/health` is unauthenticated and discloses version — minor fingerprinting on LAN.
- **Root Cause:** Admin-trusted configuration assumed safe.
- **Corrections Applied:** None — read-only phase; SSRF guard scheduled Phase 3.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Well-defended API; SSRF guard is the main addition needed.

### Point 6: Sensitive information exposure

- **Review:** Secret-pattern scan of whole repo (filenames only), env handling, secret storage design.
- **Current Status:** No private keys, API keys, tokens, `.env` files, databases, or certificates in the repo — only `.env.example` templates. JWT secret auto-generated (48 random bytes, mode 0600, `lib/secret.js`) or env-pinned. Third-party secrets (SMTP, terminal, sync, webhook) AES-256-GCM encrypted at rest (`lib/secretBox.js`), key derived from JWT secret kept outside the DB.
- **Issues Found:**
  - [High] Hardcoded shared `UPDATER_TOKEN` value (redacted) committed in `docker-compose.yml:44,116` and `casaos/docker-compose.yml:18,85` — same value in a public repo, so it is public knowledge. The updater has no published port (internal Docker network only), which limits exploitability to something already inside the network/containers — but the token then adds no protection, and the updater controls the Docker socket (see Point 9). Must be per-install generated before shop deployment.
  - [Medium] No root `.gitignore` — a careless `git add .` at root could commit a root `.env` (compose reads one) or data files. Subfolder gitignores exist (backend/frontend), root does not.
  - [Low] `DATABASE_URL` in compose is a plain file path (not a credential) — fine, but backups of `data/` contain DB + `.jwt-secret` together, defeating secretBox separation if backed up as one bundle.
- **Root Cause:** Upstream convenience default; fork made it public under a new name without rotation.
- **Corrections Applied:** None — read-only phase; token generation + root .gitignore scheduled Phase 2/3. Value not reproduced in this report.
- **Files Modified:** None.
- **Testing:** Pattern grep (no matches), compose reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Secret handling design is good; the committed updater token must be fixed.

### Point 7: File upload validation

- **Review:** multer configs, product image pipeline, bulk import, certificate upload.
- **Current Status:** Multer memory storage with size caps (masters import 25 MB admin-only; VERI*FACTU cert 256 KB, 1 file). Product images: magic-byte sniffing (PNG/JPEG/WebP), 800 KB cap, content-hash filenames, mode 0600, remote fetch host-allowlisted. Bulk import parses CSV/XLSX server-side (csv-parse, read-excel-file) with zipGuard for archives.
- **Issues Found:**
  - [Medium] 25 MB in-memory uploads (masters.js:10) on a 2 GB shop PC: a few concurrent imports can memory-pressure the backend; no file-type filter on multer itself (parser decides) — admin-only, so risk is DoS-by-admin/accident, not attack.
  - [Low] XLSX/CSV parsers are classic XXE/zip-bomb surface; zipGuard exists and tests cover it (`zipGuard.test.js`) — verify in Phase 2 test run.
- **Root Cause:** Admin-trusted imports; low-end hardware not the design target.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Upload validation is above average; memory caps matter for the 2 GB goal.

### Point 8: Dependency vulnerabilities (version reading)

- **Review:** Manifest versions + overrides. **No `npm audit` was run** (read-only phase) — this point is PARTIALLY VERIFIED by design.
- **Current Status:** Current majors throughout; both manifests carry security `overrides` forcing patched transitive deps (postcss, sharp, brace-expansion, minimatch, fast-uri, body-parser, hono, valibot…), and Dockerfiles delete npm itself from runtime images to remove its vendored CVEs — unusually thorough.
- **Issues Found:**
  - [Medium] No Dependabot/CI in repo, so the next advisory won't be flagged automatically; overrides also rot silently.
  - [Low] `usb` and `better-sqlite3` native modules widen supply-chain surface; install scripts allowlisted via `allowScripts`.
- **Root Cause:** Automation lived in upstream CI, not copied.
- **Corrections Applied:** None — read-only phase; `npm audit` scheduled Phase 2.
- **Files Modified:** None.
- **Testing:** Version reading only.
- **Test Results:** Partially Verified — NOT TESTED by audit tooling.
- **Remaining Issues:** All above.
- **Final Assessment:** Versions look current and deliberately patched; verification pending Phase 2.

### Point 9: Docker and compose security

- **Review:** Three Dockerfiles, compose services, updater privileges, exposed ports.
- **Current Status:** Backend not published to host (internal network only); frontend on 1994; Caddy/cloudflared off by default behind profiles; USB access via narrow device cgroup rules instead of `privileged`; updater isolated in its own container, token-authenticated, target-container allowlist, image-repo pinning, rollback on failure; runtime images strip npm.
- **Issues Found:**
  - [Medium] Updater mounts `/var/run/docker.sock` and runs as root (`updater/Dockerfile` `USER root`) — Docker socket ≈ host root. Combined with the public shared token (Point 6), anything reaching the updater API on the internal network can replace containers. Isolation + no published port keep this theoretical on a single-shop LAN, but it is the highest-privilege component in the stack.
  - [Medium] Backend and frontend images run as root (no `USER` directive) with the data volume and `/dev/bus/usb` bind-mounted — container escape or app RCE lands as root with USB device access.
  - [Low] Images referenced by mutable tags (`:latest` in root compose; CasaOS pins 1.7.0) — no digest pinning; updater pulls by tag from ghcr.io/raktim94 (upstream) — supply-chain trust in upstream account.
  - [Low] No compose healthchecks or resource limits — relevant to 2 GB goal (a runaway container can starve the till).
- **Root Cause:** Appliance convenience; privilege separation partially done (updater split) but not finished (root users, shared token).
- **Corrections Applied:** None — read-only phase; non-root users + per-install token + limits scheduled Phase 3.
- **Files Modified:** None.
- **Testing:** Dockerfile/compose reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Network exposure is well minimised; privilege hardening is the remaining work.

---

## Report totals

- Points: 9
- Issues: 15 (Critical 0, High 1, Medium 7, Low 7)
- Files modified: 0 (read-only phase)
- Tests run: 0 (by design — Phase 2)
