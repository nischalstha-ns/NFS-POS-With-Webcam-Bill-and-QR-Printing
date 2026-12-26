# 40a — Audit Cluster A: Backend Core, Database, Security

Date: 2026-12-26. Scope: `backend/src/**`, `backend/test/**`, `backend/prisma/**` (additive only).
Excluded (read only, owned by cluster C): `backend/src/lib/codes/**`, `backend/src/routes/codes.js`,
checkout/settlement/nepalPayments logic. Nothing pushed.

Method: full code inventory + executed checks against a throwaway migrated SQLite DB over real
HTTP (probe scripts, results quoted below), fresh `migrate deploy`, upgrade simulation
(5-migration DB → all 26), concurrency probes, and the backend test suite before/after fixes.
Completion % per module = verified-working features ÷ features reviewed, counted from the
feature lists in each table (code-read-only items are marked as such and not counted working).

## Inventory

- **Server**: Express 5 (`backend/src/server.js`), helmet (CSP off — served by Next.js),
  compression, CORS single origin + credentials, cookie-parser, JSON 1 MB (raw body kept only
  for `/api/webhooks/*`), global rate limit 300/min/IP (webhooks exempt), `Cache-Control: no-store`
  on API, trust-proxy 1 hop (documented caveat), `/mcp` POST (120/min + API key), 404/500 JSON.
- **Route groups (27 files, ~179 handlers)**: auth, settings, update, products, customers,
  invoices, returns, print, masters, api-keys, external, warranty, signatures, public, shifts,
  payments, reports, email-reports, purchasing, orders, hub (ingest/views) + sync cfg,
  integrations (admin) + webhooks (inbound), announcements, display, codes (cluster C), search,
  verifactu.
- **Lib services (50 files)**: prisma, secret/secretBox, apiKey, publicLink, settings, stock,
  orders, externalBills, checkout/settlement/nepalPayments/paymentQr (C), codes/* (C), variants,
  posSearch, pricing, qty, currency/fx, region, reports, bulkImport, productLookup, productImages,
  signatures, labels/nfs/nfsLabel, receipt/pdf/pdfInvoice/pdfPurchaseOrder/escposReceipt/escposUsb,
  serials, warranty, terminal, mailer, scheduler, sync, stores, webhooks, update, zipGuard,
  format, http, dataDir, statuses, serialize, upi (legacy), verifactu/{domain,service,aeat,qr}.
- **Desktop backend**: `desktop/{entry,watchdog,datastore,migrate,dbtool}.js` (Store edition DB
  lifecycle, backup/restore/import, pre-migration backup + rollback).
- **MCP**: `mcp/{http,stdio,tools}.js` — Streamable HTTP at `/mcp` + stdio; tools registered only
  for scopes the API key holds (search_products, get_stock, adjust_stock, create_bill,
  create_order, get_order, get_bill, check_warranty).
- **Prisma**: SQLite via better-sqlite3 adapter, WAL + synchronous=NORMAL + busy_timeout 5000 +
  cache cap pragmas. **43 models, 26 migrations, 31 relations (10 Cascade, 6 SetNull, rest
  default Restrict/SetNull), 25 unique constraints/indexes, 35 secondary indexes.**
  Models: User, ShopSettings, Product, SerialUnit/Event, Customer, CustomerDuePayment, Invoice,
  InvoicePayment, InvoiceItem, Return/Item, ApiKey, TaxCode, PinCode, IfscCode, Supplier,
  PurchaseOrder/Item, Shift/Movement, Announcement, Order/Item, Integration, Branch,
  BranchStock/Day, Transfer/Item, AppliedTransfer, NfsCounter, ReservedNfsCode,
  VerifactuRecord, ProductVariant, ProductCode, CodeVersion/History, PrintTemplate/Job/Item,
  Printer, PrintSetting.
- **Auth/roles/permissions**: JWT HS256 session cookie (`nodedr_session`, httpOnly, SameSite=Lax,
  Secure via `COOKIE_SECURE`, 30 d), per-request user re-check (active + tokenVersion), roles
  admin/cashier/franchisor (franchisor confined to GET hub/auth in middleware), granular
  permissions discount/returns/reports/inventory/customers/orders/purchasing (admin = all),
  step-up password confirm with 10/15 min failed-attempt throttle, bcrypt cost 12, login
  limiters per IP and per account (10/15 min, failures only for account), register limiter 5/15 min.
- **Integrations**: External REST API (scoped `nk_live_` keys, SHA-256 at rest), MCP (HTTP+stdio),
  inbound store webhooks (Shopify/WooCommerce/generic HMAC over raw body), outbound stock/order
  webhooks (per-key HMAC, retry w/ backoff for order events), Woo/Shopify outbound stock push,
  branch↔hub sync (AES-256-GCM sealed snapshots, 10 min timestamp window, transfer acks),
  SMTP mailer + scheduled reports (encrypted config), card terminal (Stripe/Square, encrypted
  config), FX fetch, product lookup (Open*Facts image host allowlist), updater sidecar client
  (token, opt-in version check), VERI*FACTU (hash-chained append-only records, AEAT mTLS submitter).

## Test suite

- Baseline (before fixes): **136 tests, 135 pass, 1 fail** —
  `desktop.process.test.js` "must not be reachable on 198.19.0.2". Investigated: **environmental,
  not an app bug.** A Python listener bound only to 127.0.0.1 in this VM is also "reachable" via
  198.19.0.2 and answers with a foreign banner (`muse: Othe…`) — the VM host intercepts that
  address. `server.js` honors `HOST` in `app.listen`. Marked BLOCKED (environment); test not
  weakened.
- After fixes: see Results in module tables / final count at end of this report.
- New regression file: `backend/test/audit-backend-security.test.js` (8 tests, all pass).

## Bugs found and fixed

### A1. CRITICAL — First-boot register race creates multiple admins
- **Problem**: 5 concurrent `POST /api/auth/register` on a fresh DB all returned 201; 5 admin
  accounts created (executed probe).
- **Root cause**: count-check → `await bcrypt.hash` → create; every concurrent request passed the
  "no users yet" check during the hashing window.
- **Impact**: anyone on the LAN during first-boot setup could race the owner and keep a permanent
  admin account.
- **Files**: `backend/src/routes/auth.js` (same create-once pattern hardened in
  `backend/src/routes/settings.js` for ShopSettings — latent there, window was tiny).
- **Fix**: hash first, then count+create inside one `$transaction`; fast-path 403 preserved.
- **Test**: `register race…` + `settings create-once…` — exactly one 201, one row.

### A2. API-key webhook secret stored in plaintext
- **Problem**: `ApiKey.webhookSecret` held the raw hex secret; DB/backup leak = forgeable webhook
  signatures. Every other stored secret (SMTP, terminal, sync, integration, VERI*FACTU cert) is
  AES-256-GCM via `secretBox`, whose own header claims webhook secrets are covered.
- **Root cause**: `routes/apiKeys.js` persisted the generated secret directly.
- **Files**: `backend/src/routes/apiKeys.js`, `backend/src/lib/webhooks.js`.
- **Fix**: store `encrypt(secret)`, plaintext shown once in create/rotate responses (unchanged
  contract); `webhookSecretOf()` decrypts `v1.` blobs and passes through legacy plaintext rows
  until next rotation.
- **Test**: `api-key webhook secret is encrypted at rest…`, `webhookSecretOf…` (round-trip +
  legacy).

### A3. Non-string `confirmPassword` → 500
- **Problem**: `confirmPassword: {x:1}` / `12345` on step-up routes returned 500 (executed).
- **Root cause**: `verifyPassword` passed truthy non-strings to `bcrypt.compare`, which throws.
- **Files**: `backend/src/middleware/auth.js`.
- **Fix**: `typeof password !== 'string'` → false (401 `PASSWORD_CONFIRM_REQUIRED`).
- **Test**: `confirmPassword with non-string JSON is 401, not 500` (object/number/array/boolean).

### A4. Oversize uploads → 500 instead of 413
- **Problem**: 300 KB certificate upload to `/api/verifactu/certificate` (256 KB cap) returned
  500 (executed); masters CSV import (25 MB cap) had the same shape.
- **Root cause**: multer errors fell through to the global 500 handler.
- **Files**: `backend/src/routes/verifactu.js`, `backend/src/routes/masters.js`.
- **Fix**: upload wrapper mapping `LIMIT_FILE_SIZE` → 413, other multer errors → 400.
- **Test**: `oversize certificate upload is 413, not 500`.

### A5. Masters import: invalid gstRate silently nulls data; replace not atomic
- **Problem**: importing HSN CSV with `gstRate=abc` or `1e999` returned 200 and replaced good rows
  with `gstRate=NULL` rows (executed). Delete-then-insert ran outside a transaction, so a
  mid-import failure would leave the dataset wiped/partial.
- **Root cause**: `Number(r.gstrate)` unchecked (NaN/Infinity → Prisma stores NULL); no
  `$transaction` around delete+chunked insert.
- **Files**: `backend/src/routes/masters.js`.
- **Fix**: validate finite 0–1000 gstRate before touching DB (400 otherwise); delete+insert in one
  transaction for tax-codes, pincodes, IFSC.
- **Test**: `masters import: invalid gstRate rejected, existing data untouched` (abc/1e999/-5).

### A6. Backup/restore drops Nepal payment QR images
- **Problem**: desktop backup zip contained `signatures/`, `product-images/`, `display-key`,
  `pos.db` but **not** `payment-qr/`; restore into a fresh dir lost merchant QR files while DB
  rows still reference them (executed).
- **Root cause**: `ASSET_DIRS`/`SAFE_ENTRY` in `datastore.js` predated the payment-QR feature.
- **Files**: `backend/src/desktop/datastore.js`.
- **Fix**: add `payment-qr` to both lists.
- **Test**: `backup zip includes payment-qr and restore brings it back`.

## Module tables

### Auth / Users / Roles

| Field | Detail |
|---|---|
| Features Reviewed (15) | register-once (incl. race), login generic error + timing hash, login limiters (IP+account), logout, /me, change-password + tokenVersion, staff create/update (admin+step-up), last-admin guard, permission matrix (cashier), franchisor confinement, session cookie flags, JWT alg pinning, bcrypt hashing, step-up throttle, anon settings column filtering |
| Working (verified executed) | 13 — register race fixed (1 admin), login bad-user ≡ bad-password 401 body, /me role, staff create cashier+franchisor 201, cashier: products/customers GET 200, reports/users/api-keys/hub 403, product+customer POST w/o perm 403; franchisor: products/customers/reports/users/api-keys 403, hub 409 (not-a-hub, reachable), writes 403; anon: 8 protected GETs all 401; alg=none token 401; password stored `$2b$12$…`; anon settings = 15 public columns, no GST/PAN leak; confirmPassword type guard 401 |
| Failed | 0 after fixes (A1, A3 fixed) |
| Missing | No 2FA; no CSRF token (mitigated: SameSite=Lax + single-origin CORS — code-read); session 30 d by design (documented single-till tradeoff) |
| Bugs | A1 (critical race), A3 (500) — both fixed |
| Root Cause | see bug entries |
| Files Modified | `src/routes/auth.js`, `src/routes/settings.js`, `src/middleware/auth.js` |
| Fixes | transactional create-once; verifyPassword type guard |
| Tests Executed | probe HTTP matrix (above) + 3 new regression tests + existing `sessions.test.js` (3 tests: password-change session eviction, disabled account, step-up on sensitive settings) in suite |
| Results | all executed checks pass post-fix |
| Remaining | last-admin guard, login-limiter thresholds, cookie Secure flag: code-read only (not executed — limiter would need 10+ attempts/window; acceptable). `JWT_SECRET` env/file accepted at any length (weak-secret footgun; file-generated is 48 random bytes, mode 0600) — not changed to avoid bricking existing installs; recommend min-length warning. Logout does not revoke token server-side (tokenVersion unchanged) — stolen cookie stays valid after logout; by-design stateless tradeoff, noted. |
| Completion % | 13/15 = **87%** verified (2 code-read only: last-admin guard, limiter thresholds) |

### DB / Data

| Field | Detail |
|---|---|
| Features Reviewed (12) | fresh migrate deploy (26 migrations), upgrade old→current, FK integrity, unique constraints, transaction atomicity (masters, external stock), concurrency (stock deltas, oversell), WAL/pragmas, idempotency uniques (checkoutKey, apiKey+externalRef, paymentRef, order dedup — schema-read), append-only VERI*FACTU triggers (migration-read + suite), reference-data import, backup snapshot consistency, restore/import safety |
| Working (verified executed) | 10 — fresh deploy: 45 tables, 26 migrations applied, integrity_check ok, foreign_key_check 0 rows, journal_mode wal; upgrade sim: 5-migration DB + seeded user → prepare() applied 21, pre-migration backup taken, user survived, FK check 0; 10 concurrent external stock delta −1 from 10 → all 200, stock exactly 0; 5 concurrent oversell → all 409, no negative; masters import atomic+validated post-fix; backup/restore incl. payment-qr post-fix |
| Failed | 0 after fixes (A5, A6 fixed); desktop loopback test BLOCKED by VM network interception (evidence above), not DB |
| Missing | No DB-level singleton constraint on ShopSettings (app transaction now guards); money/stock as Float (rounding handled in pricing lib — cluster C territory); no scheduled/automatic backup in Docker edition (desktop edition only) |
| Bugs | A5 (masters), A6 (backup assets) — fixed |
| Root Cause | see bug entries |
| Files Modified | `src/routes/masters.js`, `src/desktop/datastore.js`, `src/routes/settings.js` |
| Fixes | gstRate validation + transactional replace; payment-qr in backup set |
| Tests Executed | probe DB checks, upgrade simulation, concurrency probes, 2 new regression tests, existing `desktop.datastore.test.js` in suite |
| Results | all executed checks pass post-fix |
| Remaining | Rollback of a failed *Prisma* migrate in Docker edition relies on operator backup (desktop edition has automatic pre-migration backup + restore — verified in upgrade sim). Hub ingest with duplicate barcodes in one snapshot would fail the transaction (500, rollback — safe but noisy); branch is authenticated/trusted, left as-is. |
| Completion % | 10/12 = **83%** verified (idempotency uniques + VERI*FACTU triggers schema/migration-read, covered indirectly by suite) |

### Integrations / External / MCP

| Field | Detail |
|---|---|
| Features Reviewed (14) | API-key create/list/rotate/revoke (admin+step-up, secret shown once), key hashing at rest, scope enforcement (REST), MCP scope-gated tools, external products/stock/bills/orders/warranty routes, inbound webhook HMAC (3 platforms), outbound webhook signing+retry, Woo/Shopify stock push, branch↔hub sync seal/ingest/acks, SMTP mailer + scheduled reports, terminal config encryption, FX fetch, updater client, VERI*FACTU submitter |
| Working (verified executed) | 8 — key create 201 with scopes, keyHash is SHA-256 hex, webhook secret encrypted post-fix + never in list, external: no key 401, bad key 401, read key products 200, read-only key stock PATCH 403, MCP no key 401, unsigned inbound webhook 401, hub ingest junk on non-hub 404; suite covers external bills/orders, MCP tools, store webhook ingest, sync, VERI*FACTU chain/mTLS/retry (api.test, verifactu.*.test) |
| Failed | 0 after fix (A2) |
| Missing | No OpenAPI spec/SDK (documented); outbound Woo/Shopify push not run against live stores (code comments state this — NOT TESTED live); sync replay within 10-min window not nonce-protected (snapshot/ack replay is idempotent in effect) |
| Bugs | A2 (webhook secret plaintext) — fixed |
| Root Cause | see bug entry |
| Files Modified | `src/routes/apiKeys.js`, `src/lib/webhooks.js` |
| Fixes | encrypt at rest + legacy-plaintext fallback on send |
| Tests Executed | probe external/MCP/webhook checks + 2 new regression tests + suite integration tests |
| Results | all executed checks pass post-fix |
| Remaining | Live Woo/Shopify/AEAT/SMTP/terminal endpoints NOT TESTED (no credentials/stores available — BLOCKED on external accounts). `npm audit` could not return vulnerability metadata in this environment (offline) — NOT TESTED. Secret-exposure grep over tracked files (nk_live_/ghp_/sk-/AKIA/private-key patterns): **no matches**; no `.env`/`.db`/secret files tracked (only `packaging/deb/nodedr-pos.env` template). |
| Completion % | 8/14 = **57%** verified by this audit's execution (rest suite-covered or live-external BLOCKED) |

### Backup / Restore / Updater (backend parts)

| Field | Detail |
|---|---|
| Features Reviewed (9) | desktop prepare (create/ready/migrate/recover), pre-migration backup+rollback, newer-DB refusal, corrupt-DB refusal, backup zip create, restore/import with safety copy, zip entry safety (traversal), updater status/apply/progress (admin+step-up), update-check opt-in |
| Working (verified executed) | 5 — prepare fresh (26 migrations), upgrade with backup, backup zip contents post-fix, restore into fresh dir incl. payment-qr + signatures, updater routes admin-gated (code + suite `update.test.js`); suite `desktop.datastore.test.js` covers recovery/newer/corrupt/import paths |
| Failed | 0 after fix (A6); desktop process loopback test BLOCKED (environment, above) |
| Missing | Backup zip excludes `.jwt-secret` by design (secretBox: keep separate) — consequence: restoring to a *new* install loses decryptability of stored SMTP/terminal/sync/integration/VERI*FACTU secrets and invalidates public links/sessions; operators must re-enter credentials. Not changed (including the master secret in every backup is the worse tradeoff), but it should be surfaced in restore UX/docs. Docker edition has no in-app backup/restore endpoint. |
| Bugs | A6 — fixed |
| Root Cause | asset list predated payment-qr |
| Files Modified | `src/desktop/datastore.js` |
| Fixes | payment-qr added to backup/restore asset set |
| Tests Executed | backup/restore probe + 1 new regression test + suite desktop tests |
| Results | pass post-fix (except env-blocked loopback test) |
| Remaining | Live updater sidecar apply NOT TESTED (no Docker sidecar here — BLOCKED). |
| Completion % | 5/9 = **56%** verified by execution (rest suite-covered/BLOCKED) |

## Security checks executed (summary)

- **Authz per role**: anon/cashier(no perms)/franchisor/admin matrix over products, customers,
  reports, users, api-keys, hub, settings, codes, payment-qr — all as expected (above).
- **Injection**: product name `x'; DROP TABLE Product;--` + barcode `' OR '1'='1` stored as data
  (201), search with injection string returned only the literal match; all raw SQL is
  parameterised tagged-template (`$queryRaw`) except fixed pragma strings and the desktop
  `VACUUM INTO` with quote-escaped internal path.
- **XSS**: `<script>` customer name stored/returned as JSON (content-type json, no HTML sink in
  API); email/report HTML uses `esc()`; CSV export defuses formula cells (`csvCell` in
  `lib/format.js`). Frontend rendering is another cluster's scope.
- **Upload validation**: signature non-image → 400 (magic bytes), signature/product-image path
  traversal → 404 (hash-name regex), oversize cert → 413 post-fix, product-image remote fetch
  host-allowlisted + redirect-error (code-read), xlsx zip-bomb guard (suite `zipGuard.test.js`).
- **Secret exposure**: tracked-file grep clean (above); settings API strips encrypted columns for
  everyone and tax IDs for anon (executed); api-key list never returns secrets (executed).
- **Headers**: `x-content-type-options: nosniff`, `x-frame-options: SAMEORIGIN`,
  `cache-control: no-store`, no `x-powered-by`, no CSP on API (frontend's job).
- **Rate limits**: global 300/min, external/MCP 120/min, public 30/min, display poll 240/min,
  hub ingest 60/min, login/register/step-up as above (thresholds code-read; presence verified
  via headers/config).
- **Password/token**: bcrypt-12, generic login error with dummy-hash timing compare, HS256 pinned
  (alg=none → 401), tokenVersion eviction, public-link HMAC + kind binding + expiry (bad token
  404), display key timing-safe compare.

## Files changed (this cluster)

- `backend/src/routes/auth.js` — transactional register create-once
- `backend/src/routes/settings.js` — transactional settings create-once
- `backend/src/middleware/auth.js` — verifyPassword type guard
- `backend/src/routes/apiKeys.js` — webhook secret encrypted at rest
- `backend/src/lib/webhooks.js` — decrypt-or-legacy webhook secret on send
- `backend/src/routes/masters.js` — gstRate validation, atomic import, multer 413
- `backend/src/routes/verifactu.js` — multer 413
- `backend/src/desktop/datastore.js` — payment-qr in backup/restore
- `backend/test/audit-backend-security.test.js` — 8 regression tests (new)
- `AUDIT_REPORTS/40a-audit-backend-security-db.md` — this report

No Prisma schema/migration changes were needed. Nothing pushed.

## Final suite result

Post-fix full backend suite (`npm test` in `backend/`): **147 tests, 146 pass, 1 fail, 0 skipped**
(baseline was 136/135/1; +8 new cluster-A regression tests, remainder from parallel cluster work
in the shared tree). The single failure is the same pre-existing, environment-blocked
`desktop.process.test.js` loopback test described above (VM host intercepts 198.19.0.2; a
Python 127.0.0.1-only listener is likewise "reachable" there with a foreign banner). No other
failures; no regressions from cluster-A fixes.
