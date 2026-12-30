# Security

- **Auth:** bcrypt password hashes, JWT session cookie (httpOnly), session
  revocation on logout, login rate limiting, first-run setup token,
  settings area re-locks after 1 hour, sensitive actions (backup download,
  restore, settings changes) require admin + password confirmation.
- **Authorisation:** role + granular permissions (reports, inventory,
  discount, returns, …) enforced server-side on every route; cost price is
  hidden from cashiers; permission stripping on role changes; drawer
  payouts above the threshold need a manager.
- **Web:** helmet headers, CSP, CSRF protection on mutations, CORS pinned
  to the frontend origin, upload type/size guards, zip-slip guard on
  restore/import, SSRF guards on outbound integration URLs, webhook
  signing, API keys hashed with expiry.
- **Secrets:** JWT/updater/setup secrets fail closed when short/missing in
  production; integration secrets are stored encrypted and changing a
  destination requires re-entering the secret. Never paste secrets into
  chat, issues or commits; merchant payment credentials, if ever added,
  go through secure entry only.
- **Data:** the backup zip contains the whole shop including password
  hashes — treat it as a secret. Data stays on the shop device by default;
  there is no cloud sync of sales.
- **Honest limits:** static payment QRs are cashier-confirmed (no gateway
  verification); PAN/VAT billing is format-only, not IRD/CBMS; hardware
  (printer/scanner/camera) cannot be verified from the server.

Report vulnerabilities privately to the maintainer; do not open a public
issue with exploit detail. Audit history: `AUDIT_REPORTS/` and
`docs/SECURITY-AUDIT.md`.
