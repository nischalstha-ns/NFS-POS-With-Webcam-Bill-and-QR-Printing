# 24 — PWA + cross-OS hardening (follow-up, 2026-12-25)

Owner request: "Make it fully working in all the os and make it better for
web also that work as the pwa as a webapp that can fully utilize the catchy
of browser and store the backend needs to install the location device only
in the pwa, analysis by yourself and make it better by yourself".

**Interpretation applied:** the backend installs/runs only on the local
shop device; the frontend is an installable PWA that fully uses browser
caching (app-shell cache, offline fallback, fast repeat loads), works in
Windows/macOS/Linux/Android/iOS browsers, and the whole stack installs
and runs on Windows, macOS and Linux.

## Step 1 — Analysis findings (before fixes)

### Point 26: Current PWA state
- **Review:** manifest, service worker, registration sites, icons, theme
  metadata, install prompt.
- **Current Status (before):** A manifest existed but was the *customer
  portal's* ("Loyalty & receipts" / "My receipts", one 512 icon). The
  service worker was registered **only** on `/me/[token]` (loyalty
  portal), never for the staff app. No `beforeinstallprompt` handling, no
  viewport/`theme-color` export, no Apple web-app metadata, no maskable
  icon, no offline page, no update flow.
- **Issues Found:** (Medium) Installing from the staff app would produce
  a wrongly-named "My receipts" app; staff screens had no offline shell,
  no install offer, no update prompt. (Low) Structured-data URL still
  pointed at upstream; OS list omitted macOS/Android/iOS.
- **Root Cause:** PWA work upstream targeted the customer portal only;
  the Phase 3 rebrand renamed visible UI but not the manifest.
- **Corrections Applied:** Points 27–29 below.
- **Files Modified:** see Points 27–29.
- **Testing:** code inspection + grep.
- **Test Results:** Partially Verified (analysis only).
- **Remaining Issues:** none for analysis.
- **Final Assessment:** Gap confirmed and scoped.

### Point 27: Caching + secure-context + Vercel behaviour (analysis)
- **Review:** `next.config.ts`, API proxying, Caddy profile, compose.
- **Current Status (before):** No explicit cache headers anywhere; HTML
  `private, no-cache` (correct for auth pages), hashed `/_next/static`
  immutable by Next default. Frontend proxies `/api/*` server-side to
  `BACKEND_URL` (default `localhost:4000`) — so on Vercel every API call
  fails and login looked simply broken, with no explanation. Caddy
  `https` profile exists (self-signed internal CA) for LAN HTTPS.
- **Issues Found:** (Medium) No SW/manifest/icon cache policy. (Medium)
  Hosted shell (Vercel) gave no "backend not connected" state.
  (Info) PWA install + camera require secure context: `localhost` or
  HTTPS; plain `http://<lan-ip>:1994` cannot install on other devices —
  Caddy profile is the LAN answer, with a one-time cert warning.
- **Root Cause:** caching/PWA never designed for the staff app; hosted
  frontend was an afterthought.
- **Corrections Applied:** Points 28–30.
- **Testing:** inspection; header verification after fix in Point 29.
- **Test Results:** Partially Verified.
- **Final Assessment:** Scoped.

## Step 2 — Implementation

### Point 28: PWA core (manifest, service worker, install/update UI)
- **Review:** manifest fields, SW strategies, registration, banners.
- **Current Status:** Manifest is now NFS-POS (`id`/`scope` `/`,
  `start_url` `/`, standalone, theme `#176c45`, background `#f7f9f6`,
  shortcuts to /pos /inventory /codes, icons 192/512 any + 512 maskable
  generated from the monogram on white with safe-zone padding).
  `sw.js` v2: versioned shell/static/page caches, shell precache
  (offline page, manifest, icons, logo), navigations network-first →
  cached page → `/offline.html`, hashed assets cache-first,
  stale-while-revalidate for other GETs, **`/api/*` and `/mcp`
  network-only, never cached**; failed API GET returns synthetic 503
  JSON `BACKEND_UNREACHABLE`; mutations untouched. Updates wait for user
  consent (`SKIP_WAITING` message) so a checkout is never yanked.
  `PwaManager` registers the SW app-wide, captures
  `beforeinstallprompt` (dismissible, persisted), shows update banner,
  and polls `/api/health` for a backend-down banner. New `pwa.*` locale
  keys in en/es/ne (1403/1403/1403 parity). Layout gained viewport
  theme-color (light/dark), Apple web-app metadata and icon links;
  structured-data URL/OS list corrected.
- **Issues Found:** as Point 26.
- **Root Cause:** as Point 26.
- **Corrections Applied:** as above. Customer portal `/me` keeps working
  (same SW, API still never cached; health banner suppressed there).
- **Files Modified:** `frontend/public/manifest.webmanifest`,
  `frontend/public/sw.js`, `frontend/public/offline.html` (new),
  `frontend/public/icon-192.png` / `icon-512.png` /
  `icon-maskable-512.png` (new, binary), `frontend/components/PwaManager.tsx`
  (new), `frontend/app/providers.tsx`, `frontend/app/layout.tsx`,
  `frontend/lib/locales/{en,es,ne}.ts`.
- **Testing:** `frontend/test/pwa.test.ts` (new): manifest validity +
  icons exist, SW shell/API-network-only/offline assertions, locale
  parity. Frontend suite **41/41 pass** (38 + 3 new). Production build
  passes. ESLint clean on touched files.
- **Test Results:** Pass (automated); real-device install NOT TESTED.
- **Remaining Issues:** iOS has no install prompt (manual Add to Home
  Screen, documented); dark-mode monogram contrast is a separate
  already-raised item.
- **Final Assessment:** Complete as far as this environment can verify.

### Point 29: Browser cache utilisation (headers + compression)
- **Review:** response headers for SW, manifest, icons, static, HTML.
- **Current Status:** `next.config.ts` `headers()`: `/sw.js`
  `no-cache, no-store` + `Service-Worker-Allowed: /`; manifest
  `application/manifest+json`, 1 h; icons/logo 7 d + SWR; offline page
  1 h; `/_next/static/*` immutable 1 y (explicit). `compress: true`
  stated explicitly.
- **Corrections Applied:** as above.
- **Files Modified:** `frontend/next.config.ts`.
- **Testing:** production standalone server run locally; curl verified:
  `/sw.js` 200 no-store; manifest 200 correct type + max-age=3600;
  `/offline.html` 200; `/icon-192.png` max-age=604800; hashed JS
  `immutable`; `/login` HTML `private, no-cache` (correct) with
  `Content-Encoding: gzip`; theme-color + manifest + apple meta present
  in HTML.
- **Test Results:** Pass.
- **Remaining Issues:** none known.
- **Final Assessment:** Complete.

### Point 30: Backend-local clarity + install documentation
- **Review:** health endpoint, banner copy, README install docs.
- **Current Status:** `/api/health` already existed; `PwaManager` polls
  it (30 s + on `online`) and shows a trilingual backend-down banner
  with Retry — this is also the Vercel-shell state. README gained
  "Install as an app (PWA)" section: backend-on-shop-device model,
  secure-context rule, Caddy HTTPS profile for LAN install/camera,
  per-OS install steps (Windows/macOS/Linux/Android/iOS), update flow,
  hosted-shell honesty note.
- **Files Modified:** `frontend/components/PwaManager.tsx`, `README.md`.
- **Testing:** build + header run above; banner logic by inspection.
- **Test Results:** Partially Verified (no browser here to click through).
- **Remaining Issues:** visual banner check on real devices.
- **Final Assessment:** Complete pending owner visual check.

### Point 31: Cross-OS hardening
- **Review:** launchers, line endings, Docker platforms, engines, paths.
- **Current Status:** `.bat` is CRLF, `.sh` LF, paths quoted
  (`cd /d "%~dp0"`, `dirname` quoted) — but nothing enforced endings on
  clone. Dockerfiles use `node:24-alpine` (multi-arch amd64/arm64).
  Engines present (frontend ≥20.9, backend ≥20). `AGENTS.md` said
  default branch `master`; actual is `main`.
- **Corrections Applied:** new `.gitattributes` (`*.bat/*.cmd/*.ps1`
  CRLF, `*.sh/*.yml/*.yaml` LF); `AGENTS.md` branch corrected to `main`.
  Launchers/quickstart unchanged (already stub-tested in reports 21/23;
  no code change needed).
- **Files Modified:** `.gitattributes` (new), `AGENTS.md`.
- **Testing:** `file` line-ending check; inspection.
- **Test Results:** Partially Verified — real Windows/macOS/Linux Docker
  installs NOT TESTED here (no such machines in this VM).
- **Remaining Issues:** owner runs `NFS-POS.bat` on Windows and
  `start.sh`/quickstart on macOS/Linux once each.
- **Final Assessment:** Hardened as far as verifiable here.

## NOT TESTED (owner hardware)
- PWA install on real Android/iOS/Windows/macOS/Linux devices; install
  banner appearance; offline launch of installed app; update prompt.
- LAN install via Caddy self-signed HTTPS on a phone (cert acceptance +
  install offer + camera).
- Docker install/run on real Windows/macOS/Linux, ARM64 device.
- Visual check of banners (light/dark, Nepali layout).
