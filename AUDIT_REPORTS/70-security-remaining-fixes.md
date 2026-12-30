# 70 — Security remaining fixes (audits 60/61/66/67 leftovers, 2026-12-30)

Scope: code-side only, local tree, no live data, AGPL notices untouched.
**Not pushed** — push list in `~/workspace/sec-nfs-push.txt` for parent.

## Auth / permissions / session
- Invoice bulk list: buyer PAN/address stripped without `reports`;
  `withTotals` aggregate over all history is reports-only (others get
  page totals, Sales screen unchanged); search-by-PAN reports-only.
- Global search invoice section needs `returns` or `reports`.
- Face descriptors + recognize-confirm need `customers` (biometric bulk).
- Checkout spending customer credit/loyalty, udharo, or due collection
  needs `customers`; checkout no longer overwrites stored customer
  PAN/address (fills only when missing — phone-match identity rewrite).
- Cashier drawer expense / shift cash-out over 10,000 needs
  manager/admin (small kharcha unchanged).
- Password hashing: SHA-256 digest pre-hash before bcrypt (72-byte
  truncation: passwords differing only after byte 72 verified equal).
  Legacy hashes verify + migrate transparently on login.
- Franchisor logout now revokes token (readSession hid franchisors).
- Last-admin guard moved inside transaction (parallel demote race).
  Role change deliberately does not end the session: role/permissions
  are reloaded per request and unlock routes are admin/manager gated.
- API keys: optional `expiresAt` (schema + migration
  `20270108000000_api_key_expiry`, additive, existing keys unaffected),
  enforced in apiKeyAuth, settable via API (no UI yet).
- JWT secret: min 32 chars fail-closed (env + file; empty file no
  longer = empty secret), atomic `wx` create (first-boot race), chmod
  0600 on existing file. Setup token: min 16 chars (env + file).
- Portal bearer link TTL 365d -> 90d. Display key: admin+password
  rotate endpoint `POST /api/display/link/rotate` (audited), viewer
  map pruned/capped.

## Injection / SSRF / upload / secrets
- Host-header link poisoning: `publicBaseUrl` trusts Host only for
  localhost/private-IP/single-label LAN/`.local`/configured frontend
  host; arbitrary public Host falls back (signed receipt/portal token
  harvest via poisoned link). PUBLIC_BASE_URL still wins.
- Content-Disposition filename sanitization (barcode/invoice-number
  header injection) in print/external/public/purchasing.
- Masters CSV import: settings-unlock required (was admin-only
  destructive replace), multer files/fields/parts limits, 250k row
  cap, field length caps.
- Raw unbounded fetches moved to SSRF-pinned body-capped safeFetch:
  FX rates, card terminal (secret header, redirects refused), update
  check/GHCR/updater calls. Updater token <32 chars = not configured.
- Webhook ingress: per-integration rate limit 300/min (keyed by
  platform+id, not spoofable IP); legacy plaintext webhook secrets
  encrypt-on-first-use.
- External stock idempotency: scoped per API-key+SKU (was global —
  cross-integration replay/squat), bounded 10k entries, concurrent
  retries share one in-flight execution.
- Stored-secret destination change now clears secrets unless
  re-entered: Woo baseUrl / Shopify domain (integrations), sync hub
  URL/branch code, SMTP host/user, terminal provider switch
  (Stripe secret never sent to Square). SMTP: mandatory STARTTLS /
  TLS>=1.2 so password never goes plaintext. Email send-now needs
  settings unlock (UI wired through password-confirm flow).
- Backup/restore now includes `entity-images/` (customer/supplier
  photos were silently dropped while DB rows referenced them).
- Pickup codes 6 -> 8 chars, rejection sampling, unique among open
  orders (collision handed over wrong order).

## Updater / print-bridge
- Updater: token min 32 fail-closed, hash-then-compare (length
  timing), downgrade refusal (same-version repair allowed), docker
  response cap 16MB + timeouts, server header/request timeouts.
- Print-bridge: token printed only when first generated (was every
  start — live credential in logs/scrollback); README updated.

## Recheck evidence
- New `backend/test/security-70.test.js` 11/11.
- Backend full suite **251/252** — only pre-existing VM fake-IP
  `desktop.process` (198.19.0.2 reachable), unrelated. (Earlier runs
  surfaced the deployment webhook-flood expectation, updated for the
  new per-integration limit, and a role-change session-bump that broke
  demotion continuity — reverted, see above.)
- Frontend 327/327, tsc clean, lint PASS, production build PASS
  (29 routes). Print-bridge 28/28.
- Fresh-DB `prisma migrate deploy`: all migrations applied.
- npm audit NOT RUN: registry audit endpoint 403 policy_denied in
  this environment (both packages).

## NOT TESTED / remaining (owner/product decisions, not code-safe here)
- Docker runtime (updater downgrade path, caps, HTTPS cookie),
  shop-device/hardware/visual, real SMTP/terminal/Woo/Shopify.
- Backup zip still unencrypted (contains password hashes; admin +
  password gated) — encryption needs a key-management decision.
- CSP `unsafe-inline` script (Next nonce would break static PWA
  shell), audit-log hash chain, Docker image pinning/root backend/
  updater docker-socket (inherent to sidecar design), password
  policy stays 8 chars (shop usability), plain-HTTP LAN session
  sniffing (12h cap + warning already), API-key expiry UI,
  display-key rotate UI button (API only).
- Behaviour changes to note: portal links minted now expire in 90d;
  drawer cash-out >10,000 needs manager/admin; changing integration/
  SMTP/terminal/sync destination requires re-entering its secret;
  short JWT_SECRET/UPDATER_TOKEN/NFS_SETUP_TOKEN now refuse to run.
