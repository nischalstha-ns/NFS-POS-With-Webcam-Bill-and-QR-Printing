# 26 — Codes Center Backend (2026-12-25)

Status: **PASSED** for backend scope (P2/P7/P8/P9/P10 below). No frontend,
print-bridge, or other-route files touched; nothing pushed. No new npm deps
(`pdfkit` + `qrcode` reused). Existing `/api/codes` endpoints
(`GET /`, `POST /generate`, `POST /reserve`, `GET /reserved`,
`GET /:id/label`, `GET /:id/zpl`) unchanged in behaviour; all new routes are
admin-only via the existing `router.use(requireAuth, requireAdmin)`.

## Phase statuses
- **P2 code engine + DB — DONE.** Additive Prisma models `ProductCode`,
  `CodeVersion`, `CodeHistory`, `PrintTemplate`, `PrintJob`, `PrintJobItem`,
  `Printer`, `PrintSetting` (audit-25 frozen schema; `Product` gained only
  back-relations `codes`/`printJobItems`). Migration
  `20261226000000_codes_center` is new tables/indexes only, generated with
  `prisma migrate diff` from the schema. Verified: `prisma validate`,
  `prisma generate`, `prisma migrate deploy` on a fresh temp DB, and an
  upgrade simulation (all prior migrations + a legacy product row, then the
  codes migration — product intact, 8 new tables present).
  Engine (`lib/codes/engine.js`): CODE128 subset-B charset + mod-103,
  CODE39 charset + optional mod-43, EAN13/EAN8/UPCA/UPCE GTIN-only with
  correct GS1 check digit and UPC-E expansion validation — a GTIN is never
  derived from an NFS id (rejected with a clear error; legacy
  `nfsLabel.normalizeEan13` untouched, only its ISO EAN-13 module encoder is
  reused for validated values). Module encoders for CODE128/39, EAN13/8,
  UPCA/E. QR payload builder from settings (nfs/sku/name/price/url toggles,
  url template/base URL; compact default = bare NFS code, multi-field =
  compact JSON, non-compact = labelled lines).
  Lifecycle: lazy idempotent NFS mirror backfill, assign/generate per
  product, regenerate (requires `{confirm:true}`; old code ARCHIVED +
  `CodeVersion` rows + history, `product.nfsCode` updated, counter
  allocation atomic inside the transaction), deactivate/archive/restore.
  All history append-only through one `recordHistory()` helper with snapshot
  fields. Overview = real counts; list is paginated/searchable/filterable/
  sortable with `lastPrintedAt` (exact-code or product-level print history).
  Templates CRUD + duplicate; the 6 named NFS seed templates are created
  once (seeded flag in `PrintSetting`, so deleting a seed does not
  resurrect it).
- **P7 print queue — DONE.** Jobs with `idempotencyKey` (duplicate returns
  the existing job, HTTP 200, no double history; concurrent-duplicate
  P2002 also returns the winner), item snapshots, per-item status/error
  (partial failure: invalid items FAILED, valid items proceed; all-failed
  job is FAILED), statuses DRAFT/VALIDATING/QUEUED/PAUSED/RENDERING/READY/
  SUBMITTED/PROCESSING/COMPLETED/FAILED/CANCELLED/UNKNOWN, cancel/pause/
  resume/retry/reprint, progress/completed/failed label fields, 5000-label
  per-job cap with a clear error. Recovery: `recoverJobs()` moves
  RENDERING/PROCESSING/VALIDATING jobs back to QUEUED with the reason in
  `error`; called lazily on the first jobs request (server.js untouched).
- **P8 PDF engine — DONE.** Vector bars (module rectangles, quiet zones)
  and QR modules (`qrcode.create`) via pdfkit, streamed to the response
  (`doc.pipe(res)`, chunked rendering with `setImmediate` every 100
  labels; bridge submission collects a buffer). Layout: A4/A5/A3/Letter/
  Legal/custom/roll, margins/gaps, auto or explicit columns/rows,
  orientation, rotation 0/90, border, padding, show-fields
  (name/sku/nfs/barcodeText/price/variant/logo), header/footer, exact-mm
  output (scale100). Modes barcode/qr/both/info, multi-page,
  `NFS_Codes_YYYY-MM-DD_HH-MM.pdf` filename, `GET /jobs/:id/pdf` records
  `PDF_GENERATED` (job stays READY — generating a PDF is not printing;
  bridge jobs keep SUBMITTED), `POST /calibration.pdf` (100 mm reference
  line, 10 mm rulers, true-position label outlines).
- **P9 history — DONE.** `GET /history` filters (search/action/productId/
  printer/status/date range) + pagination; `GET /history/export.csv` with
  RFC-4180-style quoting (capped at 10,000 rows per export).
- **P10 bridge client + settings — DONE (client side).**
  `GET /bridge/status`, `GET /printers` (bridge discovery merged with saved
  role/language; discovered printers upserted with `lastSeenAt`; absent or
  unreachable bridge ⇒ `{connected:false, printers: saved-only}` — honest,
  no fake printers), `PUT /printers/:key`, `POST /printers/test`,
  `POST /printers/sample` (sample payload generated only when a language is
  configured: pdf/zpl/epl/tspl/escpos; raw languages never guessed),
  bridge-output jobs submit the rendered PDF base64 to bridge `POST /print`
  and record SUBMITTED/FAILED honestly (never COMPLETED). 3 s timeout,
  `x-bridge-token` header. Settings `GET|PUT /settings`: QR config,
  bridge URL, write-only token stored AES-GCM-encrypted via
  `lib/secretBox.js` (response carries `tokenSet` only); env
  `PRINT_BRIDGE_URL`/`PRINT_BRIDGE_TOKEN` take precedence.
  Assumed bridge contract (P6 builds to this): `GET /status`,
  `GET /printers` → `{printers:[{key,name,capabilities?}]}`,
  `POST /print {printerKey,format,filename,dataBase64,jobId,labelCount}`,
  `POST /test {printerKey}`, `POST /sample {printerKey,kind,format,dataBase64}`.

## Files
- `backend/prisma/schema.prisma` (additive models + Product back-relations)
- `backend/prisma/migrations/20261226000000_codes_center/migration.sql` (new)
- `backend/src/lib/codes/engine.js` (new) — validation/check digits/encoders/QR payload
- `backend/src/lib/codes/layout.js` (new) — paper/layout geometry, label cap
- `backend/src/lib/codes/pdf.js` (new) — vector label + calibration PDF
- `backend/src/lib/codes/service.js` (new) — settings, history, mirror, templates, jobs, recovery
- `backend/src/lib/codes/bridge.js` (new) — bridge client, printer merge
- `backend/src/lib/codes/index.js` (new) — re-exports
- `backend/src/routes/codes.js` (extended; existing endpoints unchanged)
- `backend/test/codes-center.test.js` (new)
- `AUDIT_REPORTS/26-codes-backend.md` (this file)

## API added (all admin-only, under `/api/codes`)
`GET /overview` · `GET /list` · `POST /validate` ·
`POST /products/:id/codes` · `POST /products/:id/regenerate` ·
`POST /entries/:id/deactivate|archive|restore` ·
`GET /history` · `GET /history/export.csv` · `GET|PUT /settings` ·
`GET|POST /templates`, `PUT|DELETE /templates/:id`,
`POST /templates/:id/duplicate` · `POST /jobs`, `GET /jobs`,
`GET /jobs/:id`, `POST /jobs/:id/cancel|pause|resume|retry|reprint`,
`GET /jobs/:id/pdf` · `POST /calibration.pdf` ·
`GET /bridge/status` · `GET /printers`, `PUT /printers/:key`,
`POST /printers/test`, `POST /printers/sample`

## Tests
`node --test test/codes-center.test.js test/nfs.test.js` → **13/13 pass**
(codes-center 8/8, nfs regression 5/5). Only these two files were run, per
task scope. Coverage: GS1 vectors incl. every UPC-E expansion class,
encoder lengths/guards/checksums, QR payload toggles, layout page counts,
PDF magic + A4 MediaBox + multi-page, admin-only, assign + bad-GTIN
rejection, regenerate history preservation, idempotent job (no double
history), partial item failure, label cap, template seed/CRUD/duplicate,
queue pause/resume/cancel/retry/reprint, restart recovery, CSV escaping,
bridge absent (honest) and bridge present via a fake bridge HTTP server
(discovery merge, token header, test/sample ZPL, bridge job SUBMITTED,
bridge-down job FAILED).

## Contract deviations / decisions
- `PAUSED` added to the job status list (pause/resume require a state;
  audit list had none).
- GTIN input one digit short (body without check digit) is accepted and
  completed to the full GTIN; a full-length value with a wrong check digit
  is rejected. Non-digit/internal codes are always rejected for GTIN types.
- CODE39 `checkDigit:true` on assign stores the mod-43 character in the
  value so it prints; `expectCheckDigit:true` validates a supplied one.
- PDF/browser jobs are created `READY` (renderable immediately);
  `COMPLETED` is never set by the backend — only a future bridge/OS
  confirmation could justify it, and SUBMITTED is reported instead.
- History CSV export capped at 10,000 rows; list `lastPrintedAt` sort
  loads matching entries in memory (shop-scale fine).
- Rotation 90 rotates label content within the label box (non-square
  labels may clip); header/footer sit inside the margins.

## NOT TESTED
- Real print bridge / real printers (fake bridge server only); Windows and
  macOS bridge behaviour (P6); ZPL/EPL/TSPL/ESC-POS on hardware.
- Visual label appearance on paper / scanner readability of printed bars.
- 5000-label job render time/memory on 2 GB hardware; concurrent duplicate
  idempotency under load (P2002 path implemented, not load-tested).
- Browser-print output path (frontend, P3–P5) and the rest of the backend
  test suite (only codes-center + nfs run, per scope).
