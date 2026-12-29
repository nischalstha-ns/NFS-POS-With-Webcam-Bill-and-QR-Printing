# 61 — Security fixes part A: setup token, cashier permissions, session (2026-12-29)

Implements audit 60 items: Critical (first-boot takeover), High 1 (cashier
bulk data access), High 6 (session transport/revocation). **Not pushed.**
Other audit-60 items (stored-secret destination, backup zip, scanner caps,
SSRF/headers/WS) are separate parallel work, untouched here.

## 1. First-admin setup token

- New `backend/src/lib/setupToken.js`: token from `NFS_SETUP_TOKEN` env, else
  generated (144-bit) into `<data folder>/setup-token.txt` (0600), printed
  once per process to the server log while onboarding is pending
  (`GET /api/auth/status` triggers it, so opening the onboarding screen is
  enough; `docker compose logs backend` shows it).
- `POST /api/auth/register` requires it (`setupToken` field or
  `x-setup-token` header, constant-time compare) → 403
  `SETUP_TOKEN_REQUIRED` without/with wrong token. Token file deleted after
  the admin is created. No localhost bypass: LAN browsers arrive through the
  frontend proxy, so every caller would look local.
- `POST /api/settings` (create-once) requires an admin session (normal
  onboarding step 2) or the setup token.
- Onboarding UI: setup-token field + hint (en/ne/es). README install section
  documents where to find it. Packaging e2e reads the token file.
- Tests pin a known token via env in `test/helpers.js` (client auto-presents
  it on register unless a test passes its own).

## 2. Cashier permissions

Permission-gated (403 `PERMISSION_DENIED` without the right; admin/manager
unaffected, franchisor unchanged):

- `reports`: `GET /api/invoices/summary`, `/analytics`, `/export.csv`,
  `GET /api/shifts/day-summary` (whole-shop incl. cost/profit). Reports
  routes were already gated. A cashier's own till (`/shifts/current`,
  open/movement/close, own shift list) stays open.
- `customers`: customer list, top-loyalty, due-summary, udharo, dena-baki,
  top-due, overdue, history, ledger, due-payments, portal-link.
  Single-customer till lookups (`/customers/phone/:phone`,
  `/customers/by-card/:uid`) stay open to any signed-in cashier but strip
  `panNumber`/`gstin`/`cardUid`. Note the default cashier permission set
  still includes `customers` (POS customer search + udharo at the till use
  it); removing it in staff settings now actually closes the customer book.
- Bulk export: `Buyer PAN` column removed from `invoices/export.csv`;
  `cardUid` stripped from the customer list. (Buyer PAN stays in the gated
  customer search — POS autofills it — and on single bills.)
- Global search: customer section needs `customers`, supplier section needs
  `purchasing`; products/invoices unchanged.
- Staff-safe settings: signed-in non-admin/non-manager gets an allowlist
  (till/receipt/payment-display fields). Sync hub, backend connection, card
  terminal, report e-mail, VERI*FACTU cert, legacy UPI id, signature file
  and bill-number seed no longer reach a cashier. Shop PAN stays (printed on
  every bill). Anonymous view unchanged; secret columns still never sent.

Known UX consequence: a cashier without `reports`/`customers` sees empty
dashboard widgets (summary/analytics/top-due calls 403) instead of shop
totals — intended; hiding those widgets per-permission is a frontend
follow-up, not done here.

## 3. Session cookie + logout

- `Secure` is automatic when the session travels over HTTPS:
  `COOKIE_SECURE=true`, an `https://` `FRONTEND_ORIGIN`, or the request
  itself arriving over HTTPS (`X-Forwarded-Proto` under trust proxy).
  Plain-HTTP LAN installs unchanged.
- `SameSite=Lax` + `HttpOnly` on set and clear (clear now uses the same
  attributes).
- Logout bumps `tokenVersion`: the token is revoked server-side, a copied
  cookie stops working, and every session for that account (all devices)
  ends. Audited as `auth.logout`.

## Evidence

- New `backend/test/security-part-a.test.js`: 5/5 — register/settings 403
  without/with wrong token, 201 with token; cashier `permissions: []` 403 on
  16 bulk/profit URLs, own-till 200s, search sections empty, staff settings
  fields absent; `customers` perm opens book but not export/day-summary;
  export has no Buyer PAN; logout replay 401; HTTPS login cookie
  `Secure; SameSite=Lax; HttpOnly`, HTTP login not Secure-flagged.
- Regression: sessions+search+udharo+area4 16/16;
  audit-backend-security+audit-final-fixes+api 38/38 (register-race test
  updated to present the setup token); phase-ab+nepal-billing+
  inventory-credit-sales 11/11. Frontend `tsc --noEmit` clean.
- NOT TESTED: real Docker/Caddy HTTPS deployment, Windows desktop onboarding
  reading `setup-token.txt` from LocalState, packaging e2e script run.
