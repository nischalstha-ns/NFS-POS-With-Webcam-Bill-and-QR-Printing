# 61 — Security Fixes (Critical + High + feasible Medium) + POS header layout (2026-12-29)

Nischal approved: "Yes — security fix haru gara, recheck garera push gara", plus POS header sub-buttons right of POS Checkout title. Fixes per `60-security-remaining-improvements.md`. Detail part A: `61-security-part-a-setup-permissions-session.md`.

## Critical
1. **First-admin setup token** — 144-bit token (`NFS_SETUP_TOKEN` env or `<data>/setup-token.txt` 0600, printed to server log while onboarding pending), constant-time compare, deleted after admin creation. `POST /api/auth/register` 403 `SETUP_TOKEN_REQUIRED` without it; settings create-once needs admin session or token. No localhost bypass (proxy makes all callers look local). Onboarding UI field + README documented. Fresh install: `docker compose logs backend` or data/setup-token.txt bata token linu.

## High
2. **Cashier permissions** — `reports` gates invoices summary/analytics/export.csv + day-summary (cost/profit); `customers` gates list/udharo/dena-baki/ledger/history/portal-link/due views. Own till stays open; single phone/NFC lookup strips PAN/GSTIN/cardUid; export Buyer PAN column removed; search sections follow perms; staff-safe settings allowlist (shop PAN kept). Cashier 403 tests on 16 URLs.
3. **Stored-secret exfiltration** — backend-connection test / Codes bridge URL change: stored secret to new destination requires admin password confirm (401 `PASSWORD_CONFIRM_REQUIRED`) or re-entered secret; audited. Frontend retry-with-password.
4. **Backup zip bomb** — central-directory caps before inflation (≤10k entries, ≤512MB/entry, ≤1GB total, ratio caps, ZIP64 refused), allowlisted entries only inflate, path confinement, validate = admin + password before body buffered, audited.
5. **Audit** — cash-drawer.open (success+fail), dena-baki payout, credit adjustment, portal-link mint, scanner pairing/revoke/config, exports (invoices/codes/inventory/gstr/tax).
6. **Mobile scanner** — pairing create/revoke manager/admin only (cashier 403), single-use default, multi-use admin config only, phone `minimalProduct` no nfsCode/purchase price.
7. **Session** — cookie Secure auto on HTTPS, SameSite=Lax+HttpOnly, logout bumps tokenVersion (copied cookie dies), audited.

## Medium (feasible, done)
CSP + security headers (frontend + backend helmet), CSRF Origin check on cookie mutations, WebSocket Origin check + connection caps (64/16 per IP), SSRF guard completion (v4/v6/metadata, DNS pinning anti-rebinding, redirect refusal, body caps; webhooks/Woo public-https only, bridge/sync LAN-allowed metadata-refused), ESC/POS control-byte sanitization choke point, CSV formula injection escaping everywhere, Docker frontend USER node + cap_drop/no-new-privileges (backend caps minimal; fixed-uid backend skipped — root-owned data/USB printer risk, entrypoint drops to host UID).

## POS header layout (same push)
Sub-buttons (Customer display, Payment sound, Scan beep, Scan with camera, Mobile scanner, Hold cart) moved into top title bar right-aligned beside "POS Checkout" heading, compact, wrap small screens. Functions/keyboard preserved. Shortcut help stays in AppShell (not duplicated).

## Recheck (full, after integration)
- Backend **229/230** — only pre-existing VM fake-IP `desktop.process` (198.19.0.2 reachable), unrelated.
- Frontend **295/295**, tsc clean, production build passes.
- i18n parity **2482/2482/2482** en/es/ne.
- Fresh-DB `prisma migrate deploy`: all migrations applied.
- New tests: security-part-a 5/5, security-fixes-b 5/5, security-medium 7/7, POS header layout test.

## NOT TESTED / remaining
Docker runtime (compose caps, frontend node user, HTTPS cookie via Caddy), shop-device visual (POS header, cashier 403 dashboard widgets), printer/USB with caps, Windows onboarding token, npm audit (offline). Cashier Mobile Scanner panel buttons visible but server 403. Backup >1GB images refused by cap. HSTS skipped (plain-HTTP LAN primary).
