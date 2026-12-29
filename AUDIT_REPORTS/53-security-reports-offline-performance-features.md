# 53 — Area 4: Security / Reports / Offline / Performance / Features

Scope: SEC-001..005, REPORT-001..005, OFFLINE-001..005, PERF-001..006,
FEATURE-001/002/004/006/007 verify, 008/009/010 roadmap. Not pushed.
POS page, inventory/credit code and locale files untouched (i18n keys
listed at the end for the integrator; new UI casts keys until they land,
so runtime shows the key string until then).

## Security

### SEC-001 Manager role — FIXED NOW (was missing)
Roles now: franchisor (read-only hub) < cashier (granted rights, discount
cap) < **manager** < admin. Manager matrix is fixed in
`backend/src/middleware/auth.js` (`MANAGER_PERMISSIONS`): discount,
returns, reports, inventory, customers, orders, purchasing — i.e. refunds,
price/stock changes, reports, purchasing are manager work. Admin-only
stays: staff accounts, shop/tax/payment settings, payment QR, backend
connection, API keys, Codes Center, bill cancel, expense edit/delete,
backup/restore, audit log, app update. Discount cap still applies to a
manager when `maxDiscountPercent` is set (checkout caps every non-admin);
null = uncapped. Creating/promoting to manager forces the matrix
(per-user permission lists ignored); demoting manager→cashier without an
explicit list resets to cashier defaults so rights never silently survive.
Frontend: `Role` type, `lib/perm.ts` (`isManager`, `can()`), Team panel
role option + manager note + optional discount cap, role label.
Note: `settings/UsersPanel.tsx` is dead code (not imported; TeamPanel is
the live UI) — left untouched, still admin/cashier only; delete or update
when convenient.

### SEC-002 Sensitive-action authorization — VERIFIED + gaps closed
| Action | Gate | Verdict |
|---|---|---|
| Refund/return (`POST /returns`) | `returns` right + password confirm | already done |
| Exchange refund in checkout | `returns` right + password confirm | already done |
| Discount | `discount` right + per-user % cap, server-enforced | already done (no password, by design — cap is the control) |
| Bill cancel | admin + password + reason, stock/loyalty reversed | already done (manager cannot — deliberate) |
| Price change / stock adjust / product delete / bulk edit / import | `inventory` right (manager/admin, or cashier if granted) | **gap:** no password confirm and no attribution. Inventory code was out of bounds this round, so attribution is fixed centrally (SEC-003 middleware logs every product mutation with user/time); password step-up for price/stock fields is recommended to the inventory owner — one `requirePasswordConfirm` on PUT/bulk-edit/delete when sellingPrice/purchasePrice/stock changes. |
| Staff create/update, settings, payment QR, backend connection, API keys, sync config, update apply | admin + password confirm | already done |
| Backup download / restore | admin + password confirm | fixed now (new endpoints) |

### SEC-003 Audit log — FIXED NOW (was missing)
New `AuditLog` model + migration `20270104000000_area4_audit_log`
(additive). `lib/audit.js`: explicit `audit()` calls (login success/fail,
password change, user create/update with role from→to, return.create with
refund amount/method, invoice.cancel with reason, backup create /
restore staged / cancelled) plus `auditMutations` middleware in
`server.js` attributing sensitive mutations in other areas (products
create/update/delete/import/bulk-edit, settings, customers, due payments,
expenses, purchasing, API keys, sync, payments config, shifts) by
method/path/status only — bodies are never logged, secret-ish detail keys
are stripped, writes are best-effort and never fail the action.
`GET /api/audit?action=&userId=&from=&to=&limit=&offset=` admin-only
(managers don't read the trail about themselves). UI: audit panel under
Settings > Staff (admin only), filter + load-more.
Limit: checkout discounts are not individually audited (POS/checkout code
out of bounds); the discount amount is on the invoice with cashierName.

### SEC-004 Server validation spot-audit — MOSTLY DONE, one fix
Zod schemas on auth, checkout, returns, customers, purchasing, settings,
shifts, expenses, hub, integrations, apiKeys, announcements, warranty;
1 MB JSON cap, helmet, CORS pinned to frontend origin, global + login
(IP and per-account) rate limits, timing-uniform login. **Fixed:**
report date ranges silently rolled invalid dates over (`2026-02-30` →
Mar 2); `parseRange` now rejects non-existent dates with 400.
Noted, not changed (other areas): `masters.js`, `codes.js`, `print.js`,
`display.js`, `public.js` rely on manual checks rather than zod —
spot-read found caps/allow-lists in place; a zod pass there is hygiene,
not a hole found.

### SEC-005 Auth/session expiry — ALREADY DONE (verified)
30-day httpOnly SameSite=Lax cookie (deliberate single-till choice,
documented in auth.js), `secure` behind `COOKIE_SECURE` (LAN http would
break otherwise), HS256 pinned, per-request user-active + tokenVersion
check (disable/password-change/reset kills sessions immediately —
`sessions.test.js` green), step-up password confirm with its own
10/15-min failed-attempt budget for sensitive actions.

## Reports

- REPORT-001 sales — ALREADY DONE (overview, daily, heatmap, compare)
  + **FIXED NOW:** sales by cashier (`GET /reports/by-cashier`, bills/
  revenue/discounts/returns/refunds/avg bill; API bills grouped as
  "API / online") and full product margin list (`/reports/by-product`,
  capped 500; overview top-15 unchanged). Category margins already in
  overview.
- REPORT-002 profit — ALREADY DONE (gross, expenses deducted → net,
  margin %, deltas, dead-stock locked value).
- REPORT-003 inventory — **FIXED NOW:** valuation
  (`GET /reports/inventory-valuation`): units, cost/retail value,
  potential profit + margin, by category, damaged units/value separate,
  low-stock count. Variant stock counted once.
- REPORT-004 payment reconciliation — **FIXED NOW**
  (`GET /reports/payment-reconciliation`): billed vs collected per tender
  (InvoicePayment rows incl. splits; legacy fallback like day-summary),
  refunds per tender, net, and the billed≠collected gap explained in the
  open (new udharo, store credit applied, returns netted, old-due paid),
  plus due collected by method. Non-tender refunds (DUE_ADJUST/
  BILL_OFFSET) reported separately, never as cash out.
- REPORT-005 day-end — ALREADY DONE (`/shifts/day-summary`: tender
  breakdown, cash in/out, refunds, kharcha by category, due collected/new,
  counted-vs-expected, profit with expenses).
- UI: new `ExtraReportsSection` on the Reports page (by-cashier table,
  reconciliation table, valuation badges + category table, inventory CSV
  export button), following the page's selected range.

## Offline

- OFFLINE-001 local-first durability — ALREADY DONE + now visible:
  SQLite WAL + synchronous=NORMAL + busy_timeout, checkout idempotency
  key, data in visible `data/` folder, PWA shell + offline page.
- OFFLINE-002 sync queue — HONEST STATUS, no fake sync: there is no
  cloud and no per-sale queue; `GET /api/offline/status` says so
  (`mode: local`, `syncQueue: none`, `pendingSync: 0`, DB size +
  quick_check integrity, last backup, branch-sync role/last push).
  Branch→hub is a periodic encrypted snapshot push (already existed),
  last-snapshot-wins on the hub.
- OFFLINE-003 backup — **FIXED NOW:** `POST /api/offline/backup`
  (admin + password) downloads a zip in the existing desktop-datastore
  format (manifest + consistent `VACUUM INTO` snapshot + asset folders),
  so it restores in the Store edition too; a copy is kept in
  `data/backups/` so "last backup" is real.
- OFFLINE-004 restore validation UI — **FIXED NOW:**
  `POST /api/offline/restore/validate` (admin) checks integrity, schema
  and migration age (newer-version backups refused) and returns a summary
  (shop, products/invoices/customers/users) before anything happens;
  `POST /api/offline/restore` (admin + password header + UI confirm via
  summary screen) **stages** the file — it applies at next server start,
  before Prisma opens the DB (`applyStagedRestore()` in server.js boot),
  preserving current data in `backups/pre-import-*.zip` first; a failed
  apply renames the marker aside instead of boot-looping.
  `DELETE /api/offline/restore/staged` cancels. UI panel under
  Settings > Sync/Branches: status badges, backup download, file pick →
  validate → summary → restore, staged-restore banner + cancel.
- OFFLINE-005 conflict note — DOCUMENTED in UI + here: one local DB is
  the source of truth; extra tills must use the same backend on the LAN.
  Two separate installs never merge and have no conflict resolution;
  branch/hub stock view is last-snapshot-wins, transfers are idempotent
  (`AppliedTransfer`). Restoring a backup replaces, never merges.

## Performance

- PERF-001 search, large catalog — VERIFIED by running
  `backend/test/pos-search-perf.js`: at 10,000 products median 12 ms
  exact barcode, 25 ms partial name, 19 ms typo, 3 ms suggestions
  (p95 ≤ 58 ms). Candidate caps (≤300 rows) already in place.
- PERF-002 rendering/list caps — VERIFIED: products list ≤5000 (default
  2000), pos-search ≤50, global search 20/10/10/10, invoices 300,
  customers/orders/purchasing capped with pagination, reports capped,
  audit list ≤500. No unbounded list found in my areas.
- PERF-003 images — ALREADY DONE: browser downscales to 800 px JPEG
  before upload; server magic-byte checks, 800 KB cap, content-hash
  filenames, files on disk not in DB. No server transcode/thumbnails —
  acceptable at this size; roadmap if catalogs grow.
- PERF-004 large cart — TESTED NOW: 200-line checkout 626 ms, totals
  exact (new test). Checkout schema has no explicit line cap; 200 lines
  is far beyond a real basket, but a hard cap (e.g. 500) is cheap
  insurance for the POS owner.
- PERF-005/006 (startup, low-end) — VERIFIED BY INSPECTION: SQLite page
  cache capped for 2 GB tills, compression on, `docker-compose.lowend.yml`
  exists, reports aggregate in SQL with narrow columns. NOT TESTED on
  real low-end hardware this round.

## Features

- FEATURE-001 multi-register — PARTIAL (already): multiple staff/tills
  against one LAN backend, per-user shifts, checkout idempotency keys.
  No register/terminal identity on invoices or shifts, so per-till
  drawer reconciliation across simultaneous tills relies on per-user
  shifts. Roadmap: `registerId` on Shift/Invoice + till naming.
- FEATURE-002 shifts — ALREADY DONE: open/movement/close, expected vs
  counted cash incl. split-cash and standalone refunds, day-end UI.
  (Shifts list UI beyond day-end was a known open item; backend list/get
  exist.)
- FEATURE-004 loyalty — ALREADY DONE: earn/redeem with balance cap,
  loyalty discount in totals, reversal on cancel, NFC card UID lookup.
  No expiry/tiers — roadmap, owner's call.
- FEATURE-006 bulk import/export — import ALREADY DONE (CSV/XLSX,
  dry-run, duplicate detection, sample file); export **FIXED NOW**:
  `GET /api/reports/inventory-export.csv` (catalog in import-mirror
  columns, behind reports permission since it includes cost price) +
  Reports-page button. Sales CSV export already existed.
- FEATURE-007 Nepali — ALREADY DONE: ne locale at full parity with en
  (2239/2239 keys, es too), language switcher, Nepal payments/tenders,
  PAN billing. New keys below need ne/es translations.
- FEATURE-008 multi-store — ROADMAP (partial base exists): branch/hub
  snapshot sync + franchisor read-only hub + stock transfers already
  ship. Missing for true multi-store: per-store catalogs/pricing,
  consolidated P&L beyond 7-day snapshots, transfer valuation. Do not
  sell as multi-store until those exist.
- FEATURE-009 payment gateways — ROADMAP: eSewa/FonePay/QR are static-QR
  + manual confirm by design (no merchant API without credentials);
  Stripe/Square card-terminal drivers exist but are untested against
  real hardware (code says so). Dynamic QR / gateway callbacks need
  merchant accounts and webhook hosting — owner decision, credentials
  via secure entry only.
- FEATURE-010 AI forecast — ROADMAP: data is sufficient (daily series,
  heatmap, category/product margins, dead stock) for simple reorder/
  demand heuristics without any AI service; an LLM forecast adds cost and
  a network dependency to an offline product. Recommend deterministic
  reorder-point suggestions first.

## Files changed (area 4 only)

Backend: `prisma/schema.prisma` (AuditLog + role comment),
`prisma/migrations/20270104000000_area4_audit_log/`,
`src/middleware/auth.js` (manager matrix), `src/lib/audit.js` (new),
`src/routes/audit.js` (new), `src/lib/offline.js` (new),
`src/routes/offline.js` (new), `src/lib/reports.js` (by-cashier,
by-product, reconciliation, valuation, export, date validation),
`src/routes/reports.js` (5 routes), `src/routes/auth.js` (manager +
audit), `src/routes/returns.js` + `src/routes/invoices.js` (audit call),
`src/server.js` (staged-restore boot, audit middleware, 2 mounts).
Frontend: `lib/types.ts`, `lib/perm.ts`, `lib/enumLabels.ts`,
`hooks/useReports.ts`, `app/(app)/reports/ExtraReportsSection.tsx` (new)
+ `page.tsx` (render), `app/(app)/settings/AuditLogPanel.tsx` (new),
`OfflinePanel.tsx` (new), `TeamPanel.tsx` (manager + audit panel),
`SyncTab.tsx` (offline panel).
Tests: `backend/test/area4-security-reports-offline.test.js` (new, 10).

## Tests

- New suite: **10/10 pass** — manager matrix + admin-only denials,
  demotion reset, refund/cancel authorization, audit contents + filter +
  no secrets, report figures exact against seeded sales, invalid-date
  400s, offline status honesty, backup zip → validate → stage → cancel,
  staged restore boot-apply with pre-import preservation, 200-line cart
  626 ms.
- Regression: `sessions` + `audit-backend-security` + `search` suites
  12/12 pass. Frontend `tsc --noEmit` clean.
- Search perf script run at 100/1k/10k products (numbers above).
- NOT TESTED: real-device backup/restore across Docker restart (boot
  apply unit-tested; container restart path is the same code), manager
  flow in a real browser, low-end hardware.

## i18n keys needed (integrator: add to en/ne/es)

role.manager, team.roleManager, team.managerAccess,
audit.title, audit.hint, audit.filterPlaceholder, audit.empty,
audit.when, audit.who, audit.action, audit.detail, audit.loadMore,
offline.title, offline.desc, offline.localMode, offline.pendingSync,
offline.database, offline.lastBackup, offline.never, offline.branchSync,
offline.conflictNote, offline.backupConfirm, offline.backupDone,
offline.backupFailed, offline.downloadBackup, offline.chooseBackupFile,
offline.validate, offline.validateFailed, offline.validBackup,
offline.products, offline.invoices, offline.customers, offline.users,
offline.restoreHint, offline.restore, offline.restoreConfirm,
offline.restoreStaged, offline.restoreFailed, offline.cancelRestore,
offline.cancelRestoreConfirm, offline.restoreCancelled,
reports.extra.byCashier, reports.extra.cashier, reports.extra.discounts,
reports.extra.paymentReconciliation,
reports.extra.paymentReconciliationHint, reports.extra.method,
reports.extra.collected, reports.extra.refunds, reports.extra.net,
reports.extra.total, reports.extra.billed, reports.extra.newDue,
reports.extra.creditApplied, reports.extra.dueCollected,
reports.extra.inventoryValuation, reports.extra.exportInventoryCsv,
reports.extra.costValue, reports.extra.retailValue,
reports.extra.potentialProfit, reports.extra.lowStock,
reports.extra.damaged, reports.extra.category, reports.extra.units
