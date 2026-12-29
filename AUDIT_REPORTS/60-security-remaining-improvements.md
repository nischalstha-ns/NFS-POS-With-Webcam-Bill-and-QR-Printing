# 60 — Security Check + Remaining Improvements (2026-12-29)

Nischal: "Yeso Hera ta kk improve garna Baki xa ?? Security check"

Method: static code inspection in 3 areas (auth/permissions/secrets; injection/XSS/upload/SSRF/WS/Docker; roadmap verification against current code). **No code changed in this pass, nothing pushed.** The two security sub-audits reported an execution-risk notice on the tree and stopped at read-only inspection, so probes/tests/fixes below are **pending owner approval to edit+test**. Findings are code-evidenced, not probe-confirmed.

## Security verdict

Core is sound for an already-onboarded single shop on a trusted LAN: HS256 JWT with algorithm allowlist, per-request user/active/tokenVersion re-check, bcrypt cost 12, login generic error + dummy hash + per-IP/per-account rate limits, password confirmation on most sensitive admin actions, API keys 256-bit hashed with scopes, AES-256-GCM secret storage with masked returns, HMAC webhook/public-link tokens, mobile-scanner tokens hashed/expiring/revocable, no SQL/Prisma injection found (parameterised raw SQL, allowlisted sorts), no XSS found in read code (receipt/label escaping, React text rendering), uploads magic-byte sniffed + size-capped + hash-named, print-bridge loopback + constant-time token + execFile arg arrays, CORS exact single origin.

**Not safe to expose a fresh install to untrusted network before onboarding, and not safe against a malicious/curious cashier or a stolen admin session** — see High list. npm audit NOT RUN (offline/prohibition); direct dependency versions current-looking, transitive/base-image CVEs NOT VERIFIED.

## Critical (conditional)

- **First-boot takeover:** `POST /api/auth/register` creates first admin with no setup token; settings creation similar. Critical if exposed publicly before onboarding, high on untrusted LAN. Fix: setup token printed by launcher / first-boot only from localhost, or warn+block non-local first registration.

## High (fix next, in order)

1. **Cashier bulk data access:** invoices export.csv (all invoices + buyer PAN), analytics/summary, day-summary any date (incl. cost/profit), customer list/history/ledger/udharo/dena/portal-link, global search, full settings row — only `requireAuth`, bypassing `reports`/`customers` permissions. Fix: permission gates, strip PAN/GSTIN/cardUid from bulk, staff-safe settings view, audit exports/link minting.
2. **Stored-secret exfiltration via changed destination:** backend-connection test reuses stored Supabase key for a changed URL without password confirm; Codes bridge settings change `bridgeUrl` without password confirm and stored bridge token is then sent there. Fix: password confirm + never send stored secret to changed origin (re-entry required).
3. **Backup-restore zip bomb:** validate (admin, no password) inflates whole zip (`unzipSync`, 512 MB upload cap, no entry/total-uncompressed caps) → memory/disk DoS. Fix: central-directory caps like `lib/zipGuard.js`, streaming/filter, password on validate.
4. **Audit gaps:** cash-drawer open (any cashier, no audit), credit adjustment, dena-baki payout, NFC card link, scanner pairing/revoke, portal/share link minting, exports, terminal charge, update apply, failed step-ups. Fix: explicit audit events.
5. **Mobile scanner pairing power:** any cashier can create 100-use/24h pairings, revoke any device, no audit; `minimalProduct()` leaks admin-only `nfsCode` to phones. Fix: caps/ownership, remove nfsCode, audit.
6. **Session transport/revocation:** 30-day cookie, `Secure` only via env (compose default false even with HTTPS profile), logout doesn't revoke token, plain-HTTP LAN exposes password+cookie. Fix: auto-Secure on HTTPS origin, logout tokenVersion bump or server sessions, shorter admin session.

## Medium

SSRF guard incomplete (DNS rebinding, IPv6 metadata, webhook/Woo private hosts + redirects with credentials); no CSRF token/Origin check (Lax mitigates), no CSP/X-Frame-Options/nosniff headers; WS no Origin check + no connection cap, pairing token in URL, phone token in localStorage; ESC/POS control-byte injection via serial/unit/HS/PAN/invoice fields (drawer kick); unbounded remote-response buffering (product image/lookup/bridge/FX); Docker frontend root, backend root by default, updater docker-socket, unpinned images, no cap_drop; Codes CSV formula injection (local csvCell); print-bridge token printed to console; external idempotency cache unscoped/unbounded; public-link Host-header trust; bearer-link lifetimes (portal 365d) + display key access; webhook ingress no rate limit; legacy webhook secrets plaintext until rotation; JWT secret no min length + file race + data/ copy defeats secret-box; updater token min length/downgrade; audit log best-effort/no hash chain; checkout overwrites customer PAN/address + loyalty/credit by phone; expense/shift cash movements no threshold/approval.

## Low

Password policy 8 chars, bcrypt 72-byte truncation, login lockout DoS tradeoff, X-Forwarded-For best-effort limits, API keys no expiry, pickup-code entropy/expiry, error-log data leakage possibility, onboarding status disclosure, last-admin race, backup zip unencrypted (contains password hashes + display-key).

## Remaining improvements (verified still open, done items excluded)

### P0 — trust blockers
1. Inventory recovery verification + migration guard (empty new `data/pos.db` blocks volume migration; compare counts, warn/block) — S + owner check.
2. Updater image mismatch: compose local tags vs GHCR check vs no CI publishing; CasaOS/deb point at upstream images. Publish properly (M) or hide update button (XS).
3. Print-bridge Docker wiring on Linux (`extra_hosts: host-gateway`) — S.
4. Shop-device NOT-TESTED sweep (printer, labels, mobile scanner, backup restore, Easy Mode operator, existing-DB migration) — owner session.

### P1 — daily fancy-shop value
Brand field + search/chips (S–M); price/stock password step-up (S); bundles/combo + festival sets (L); alteration/measurement card (M); layaway/advance booking (M); catalog pagination >2,000 products (M); photo-per-row in bulk grid (M).

### P2
Multi-register registerId (M); variant sell-through reorder + supplier margin (M); dynamic eSewa/FonePay API after merchant credentials (M–L); dark-mode logo (XS); favorites cross-till sync (S); loyalty expiry/tiers (S–M); try-room hold + size-chart note (S); staff attendance/commission if owner wants (M); hygiene batch — dead UsersPanel, checkout line cap, zod pass, remove hidden Verifactu/IFSC heritage, CasaOS/deb decision (S); Windows 7/2GB PC decision — lightweight Linux vs browser-only till vs native packaging.

### P3 — defer
Cloud sync (XL, LAN+backup covers single shop); AI forecasting (skip — deterministic reorder shipped); Nepali voice entry (offline ASR unproven); photo search (needs bulk photos first); multi-store (until second shop); live terminal/Woo/Shopify/IRD-CBMS (owner credentials/legal).

## Suggested sequence

1. Owner approval → fix High 1–3 + drawer audit + scanner caps, regression tests, full recheck, push.
2. P0-1/P0-4 on shop device together.
3. P0-2 decision + P0-3 wiring (one infra phase).
4. P1 quick wins brand + password step-up, then alteration/layaway, bundles before festival season, pagination before SKU count bites.
