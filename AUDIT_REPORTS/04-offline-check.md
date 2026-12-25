# Phase 1 Audit — 04 Offline Verification

- **Question:** Is NFS-POS fully offline (user objective 5)?
- **Method:** Read-only. Every external host/fetch in source enumerated by grep; timers and triggers read. **Runtime confirmation is NOT TESTED** — Phase 2 will run it with networking disabled.
- **Short answer:** Core POS (sell, stock, customers, reports, printing, NFS codes) is offline by design — local SQLite, same-origin UI, no CDN/fonts/analytics at runtime. Several **optional** features need internet and fail soft. Two things phone home without being asked: the admin update check, and (only if configured) scheduled email/sync/VERI*FACTU submission.
- **Issues in this report:** 8 (Critical 0, High 0, Medium 3, Low 5)

---

### Point 1: Core POS workflows offline

- **Review:** Checkout, inventory, customers, invoices, returns, reports, shifts, NFS codes/labels, printing paths.
- **Current Status:** All data in local SQLite via Prisma; frontend talks only to its own origin (`/api/*` proxied server-side); receipts/labels/QR generated locally (pdfkit, qrcode, jsbarcode, ESC/POS USB); camera scanning is on-device (ZXing in browser). No external call in any core path found by grep.
- **Issues Found:**
  - [Low] Camera scanning from a phone/tablet over LAN needs HTTPS (browser rule) — Caddy self-signed profile or Cloudflare tunnel; the tunnel variant is **not** offline/local (see Point 9). On the till itself (localhost) it works offline.
- **Root Cause:** Browser secure-context rules, not app design.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading. Runtime offline run NOT TESTED (Phase 2).
- **Test Results:** Partially Verified.
- **Remaining Issues:** HTTPS-for-camera decision for shop setup.
- **Final Assessment:** Core POS: offline-capable by inspection.

### Point 2: Frontend assets, fonts, CDN, analytics

- **Review:** layout.tsx, globals.css, public/, external URL grep.
- **Current Status:** No CDN scripts/styles, no analytics/telemetry (no gtag/plausible/sentry), icons are lucide-react (bundled), images local. Fonts: `next/font/google` Geist/Geist Mono (`layout.tsx:3`) — Next downloads font files **at build time** and self-hosts them; runtime needs no Google contact. Service worker caches portal pages network-first, never caches API.
- **Issues Found:**
  - [Medium] Build-time font download means a from-source build on an offline machine fails; prebuilt Docker images are unaffected. Matters for the low-end/offline install story (Phase 3: vendor fonts or use system stack).
  - [Low] Landing page (`app/page.tsx`) links out to GitHub/nodedr.com and shows quickstart commands — marketing surface inside a shop appliance; harmless offline, confusing branding until rebrand.
- **Root Cause:** Next.js font optimisation defaults.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Grep + reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Runtime frontend is fully self-contained.

### Point 3: Update checks (automatic phone-home)

- **Review:** `lib/update.js`, `hooks/useUpdate.ts`, `UpdateBanner`, updater sidecar.
- **Current Status:** For **admin** users, the app shell polls update status on load, every 30 min, and on window focus (`useUpdate.ts` refetchInterval). Backend fetches `raw.githubusercontent.com/Raktim94/nodedr-pos` package.json and ghcr.io manifest (cached 10 min). Offline, it returns `checkError` and the POS keeps working. "Update now" pulls upstream images via the updater container.
- **Issues Found:**
  - [Medium] This is automatic outbound traffic to upstream infrastructure from the shop, revealing shop IP + version + timing, and it checks **upstream** — an "update" would overwrite NFS-POS with NodeDR POS. Must be disabled/repointed in rebrand (Phase 3) before shop use.
  - [Low] No setting to turn the check off entirely (dismiss hides banner per version only).
- **Root Cause:** Upstream distribution model copied as-is.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** All above.
- **Final Assessment:** Fails soft offline, but must not ship pointing at upstream.

### Point 4: Email and scheduled reports

- **Review:** `lib/mailer.js`, `lib/scheduler.js`, emailReports routes.
- **Current Status:** Scheduler wakes every 10 min but sends only if report email + SMTP configured and frequency not off (default off). SMTP via nodemailer to admin-configured host. Offline/unconfigured = silent no-op with logged error.
- **Issues Found:**
  - [Low] Sales summaries leave the shop by email when enabled — a data-egress decision the owner should make consciously (document in shop setup).
- **Root Cause:** Optional feature, off by default.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** Owner decision only.
- **Final Assessment:** Offline-safe by default.

### Point 5: Payments, terminals, UPI, WhatsApp links

- **Review:** `lib/terminal.js` (Stripe/Square), UPI QR, payments/customers routes.
- **Current Status:** Card-terminal integration calls api.stripe.com / Square APIs — needs internet, only if provider configured (default `none`). UPI QR is generated locally from the shop's UPI ID (payer's phone does the online part). WhatsApp receipt links are just `wa.me` URLs handed to the user's phone; server sends nothing.
- **Issues Found:**
  - [Low] Stripe/Square are not usable for a Nepal shop anyway (no local acquiring) — dead feature surface; eSewa/Khalti would be the local equivalent if ever wanted (not in current objectives).
- **Root Cause:** Upstream India/global feature set.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** None for offline claim.
- **Final Assessment:** Cash/UPI-QR selling is offline; card terminals are opt-in online.

### Point 6: Product lookup and FX rates

- **Review:** `lib/productLookup.js`, `lib/fx.js`, productImages remote fetch.
- **Current Status:** "Find online" queries Open Food/Beauty/Products Facts (server-side, user-triggered, suggestions only). FX refresh pulls open.er-api.com (user-triggered; manual rates work offline). Remote product photos fetched only from allowlisted Open*Facts hosts.
- **Issues Found:**
  - [Low] Lookup sends product barcodes/names to a third party when used — fine when chosen, should be labelled clearly in UI for the shop (check in Phase 2 functionality pass).
- **Root Cause:** Optional convenience features.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** UI labelling check.
- **Final Assessment:** Opt-in online; core unaffected.

### Point 7: Sync, hub, webhooks, store integrations

- **Review:** `lib/sync.js`, hub routes, `lib/webhooks.js`, `lib/stores.js`, integrations routes.
- **Current Status:** Branch→hub sync pushes every 5 min **only if** sync role/hub URL configured (default none); payloads AES-256-GCM encrypted to owner's own hub. Webhooks fire to admin-registered URLs on stock/order events. WooCommerce/Shopify push/pull only if integrations configured. All fail soft (logged, never block a sale).
- **Issues Found:**
  - [Low] Sync/webhook retries create background traffic that can look like "phoning home" in a firewall log — document for shop network setup.
- **Root Cause:** Optional multi-branch/e-commerce features.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** Documentation only.
- **Final Assessment:** Offline by default; online only by owner configuration.

### Point 8: VERI*FACTU (Spain tax submission)

- **Review:** `lib/verifactu/*`, service submitter timer.
- **Current Status:** Submitter ticks every 60s but only submits if `vfEnabled` and certificate configured (default off, TEST environment). Endpoints are Spanish tax authority (agenciatributaria.gob.es). Irrelevant for Nepal.
- **Issues Found:**
  - [Low] Dead subsystem with a live timer and cert-upload surface — remove or hard-disable in Phase 3 to shrink attack surface and confusion.
- **Root Cause:** Upstream Spain compliance feature.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Code reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** Removal decision.
- **Final Assessment:** No offline impact while disabled.

### Point 9: Cloudflare tunnel and Caddy profiles

- **Review:** Compose profiles `https`, `cloudflare-quick`, `cloudflare`.
- **Current Status:** All off by default. Caddy profile = local HTTPS with internal CA (offline-capable, cert warning). Cloudflare profiles route shop traffic through Cloudflare's network and expose the POS to the internet — explicitly not local/offline, and the quick-tunnel URL is public to anyone who learns it (auth still required).
- **Issues Found:**
  - [Medium] If the shop enables a tunnel for camera scanning, the POS becomes internet-facing: first-boot registration window (03-security Point 4), 30-day sessions, and no CSRF tokens all matter much more. Prefer Caddy LAN HTTPS for the shop; treat tunnel as advanced-only with warnings.
- **Root Cause:** Convenience vs exposure trade-off, documented in compose but easy to enable casually.
- **Corrections Applied:** None — read-only phase; shop setup guidance in Phase 3.
- **Files Modified:** None.
- **Testing:** Compose reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** Setup guidance.
- **Final Assessment:** Offline claim holds only with tunnel profiles off.

### Point 10: Install and build-time network needs

- **Review:** install.sh, scripts/quickstart.*, packaging/deb, Dockerfiles.
- **Current Status:** Every install path needs internet at install time: Docker image pulls (ghcr.io/raktim94), `get.docker.com`, apt/brew/pacman packages, git clone of upstream, npm ci in image builds, Google Fonts at frontend build. After install, runtime is offline per Points 1-9.
- **Issues Found:**
  - [Medium] No offline install bundle (prebuilt images tarball / vendored deps) — a shop with poor connectivity cannot install from this repo alone; Phase 3 low-end work should produce a single downloadable package.
- **Root Cause:** Standard Docker distribution assumptions.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Script reading.
- **Test Results:** Partially Verified.
- **Remaining Issues:** Offline bundle decision.
- **Final Assessment:** Install online, run offline — state this honestly to the owner.

### Point 11: Verdict — "fully offline" per feature

- **Review:** Consolidation of Points 1-10.
- **Current Status:**

  | Feature | Offline? | Notes |
  |---|---|---|
  | Sell / checkout / NFS codes / labels | Yes | Local DB, local QR/barcode (label page bug aside — 02 Point 1) |
  | Inventory, customers, dues, returns, reports | Yes | |
  | Receipt printing (browser/USB/PDF) | Yes | |
  | Webcam scan on till (localhost) | Yes | Phone-over-LAN needs Caddy HTTPS profile |
  | Admin update check | No — automatic | Points at upstream; disable/repoint (Phase 3) |
  | Email reports, sync/hub, webhooks, stores | Opt-in | Off by default, fail soft |
  | Card terminal (Stripe/Square) | Opt-in | Not applicable in Nepal |
  | Product lookup, FX refresh | Opt-in | User-triggered |
  | VERI*FACTU | Off | Spain only; remove |
  | Cloudflare tunnel | Opt-in | Breaks locality; avoid for shop |
  | Install/build | No | Needs internet once |

- **Issues Found:** The 8 issues counted in Points 1-10; no additional findings here.
- **Root Cause:** Upstream optional-online design + copied distribution channels.
- **Corrections Applied:** None — read-only phase.
- **Files Modified:** None.
- **Testing:** Reading only. **Runtime offline verification NOT TESTED** — Phase 2 must run the stack with networking disabled and exercise core flows.
- **Test Results:** Partially Verified.
- **Remaining Issues:** Phase 2 runtime proof; Phase 3 update-check repoint.
- **Final Assessment:** Claim "fully offline" is **true for core shop operation, false as an absolute** until the update check is disabled/repointed and install-time needs are stated.

---

## Report totals

- Points: 11
- Issues: 8 (Critical 0, High 0, Medium 3, Low 5)
- Files modified: 0 (read-only phase)
- Tests run: 0 (by design — Phase 2)
