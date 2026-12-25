# 25 — Codes Center: Phase 1 Audit & Architecture (2026-12-25)

Status: **PASSED** (investigation complete; no code changed in this phase)

## Existing architecture
- Frontend: Next.js 16.5.3 + React 19 + TS + Tailwind 4, PWA, locales en/es/ne (1403 keys parity). Codes page: `frontend/app/(app)/codes/page.tsx` (156 lines) — admin-only table of NFS codes, generate button, `CodesNfsQr` reserve-QR card, per-row HTML label + ZPL/EPL download links. No search/pagination/selection/print center/history UI.
- Backend: Express 5 + Prisma 7 + SQLite (better-sqlite3), JWT cookie auth, `requireAdmin` on all `/api/codes`. Routes: `GET /`, `POST /generate`, `POST /reserve`, `GET /reserved`, `GET /:id/label` (HTML), `GET /:id/zpl` (ZPL/EPL). Print route exists for receipts (`routes/print.js`, ESC/POS USB via `usb` pkg, pdfkit PDFs).
- DB: `Product.nfsCode String? @unique` (format `NFS-001`, pad 3, grows past 999), `Product.barcode @unique`, `Product.sku @unique`, `NfsCounter` atomic allocation (`lib/nfs.js`, conditional UPDATE…RETURNING, never reused), `ReservedNfsCode`. No code history, print job, template, or printer tables.
- Libraries already present (reuse, **no new deps**): backend `pdfkit` (vector PDF), `qrcode` (QR modules), `zod`; frontend `jsbarcode` (CODE128/39/EAN/UPC), `qrcode`, `@zxing/library` (decode in tests/browser). npm install in this VM is proxy-limited — adding deps is avoided by design.
- Existing EAN-13 encoder `lib/nfsLabel.js` is ISO-correct BUT `normalizeEan13()` derives an EAN from arbitrary input (incl. NFS codes). New engine must never do this for GTIN symbologies (prompt §2.2); legacy label path left untouched for compatibility, flagged as risk.
- Offline: whole stack local (Docker), SQLite file, PWA shell cache, `/api` network-only. Codes workflow is already local; new features must stay so.
- Linux/Windows: launchers + quickstart exist; backend in Docker **cannot see host USB/CUPS printers**. Receipt USB printing assumes device passthrough.

## Printer feasibility (honest constraints)
- Real discovery requires a **host-side print bridge**: small Node service (zero deps) on the shop device, binds 127.0.0.1, token-authenticated, origin-checked, fixed-argument `execFile` only (no shell).
  - Linux/macOS adapter: CUPS `lpstat`/`lpoptions`/`lp`/`cancel`.
  - Windows adapter: PowerShell `Get-Printer`/`Get-PrintJob` fixed scripts; PDF submission via spooler print verb (limitation documented — silent PDF printing on Windows needs a viewer; bridge reports SUBMITTED, never fake COMPLETED).
  - Android: no bridge; browser print / PDF fallback only. Not claimed otherwise.
- Backend reaches bridge via `PRINT_BRIDGE_URL`/`PRINT_BRIDGE_TOKEN` env or Codes settings; absent bridge ⇒ UI shows "bridge not connected" + PDF/browser fallback. No fake printers, no simulated success.
- ESC/POS/ZPL/TSPL raw only when printer explicitly configured with that language; never auto-sent.

## Risks
Duplicate identifiers (mitigated: DB unique + atomic counter), migration on live SQLite (additive-only tables/indexes), browser print scaling (100% option + calibration sheet + PDF primary), bulk render memory (server-side batched PDF, label cap per job), bridge security (localhost+token+payload validation), GTIN misuse (validation, no NFS→EAN conversion in new engine).

## Frozen contracts (all phases build to these)
### DB (additive migration `20261226000000_codes_center`)
`ProductCode` (productId FK SetNull, type NFS|CODE128|CODE39|EAN13|EAN8|UPCA|UPCE|QR, value, status ACTIVE|DEACTIVATED|ARCHIVED, isPrimary, version, createdBy, @@unique[type,value], indexes product/status), `CodeVersion`, `CodeHistory` (append-only, snapshot fields, batchId, printJobId), `PrintTemplate` (layout JSON), `PrintJob` (idempotencyKey @unique, status, output pdf|browser|bridge, printerKey, layoutJson, progress, error), `PrintJobItem` (product snapshot, copies, barcode/qr flags, status), `Printer` (key @unique, name, role, language, capabilitiesJson, lastSeenAt), `PrintSetting` (key/value). Existing `Product.nfsCode` remains canonical NFS id; ProductCode mirrors it (backfilled lazily/idempotently).

### API (all admin-only, under existing `/api/codes`; existing endpoints unchanged)
- `GET /overview` real stats · `GET /list?search&status&type&sort&page&pageSize&dateFrom&dateTo`
- `POST /validate {type,value}` · `POST /products/:id/codes {type,value?}` · `POST /products/:id/regenerate {confirm:true}` · `POST /entries/:id/deactivate|archive|restore`
- `GET /history?search&action&productId&printer&status&dateFrom&dateTo&page&pageSize` · `GET /history/export.csv`
- `GET|PUT /settings` (QR content config, bridge URL/token-set flag)
- `GET|POST /templates`, `PUT|DELETE /templates/:id`, `POST /templates/:id/duplicate`
- `POST /jobs {idempotencyKey,items:[{productId,copies,barcode,qr}],mode,layout,templateId?,output,printerKey?}` · `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/cancel|retry|pause|resume`, `GET /jobs/:id/pdf`, `POST /jobs/:id/reprint`
- `POST /calibration.pdf {layout}`
- `GET /bridge/status`, `GET /printers`, `PUT /printers/:key {role,language}`, `POST /printers/test {printerKey}`, `POST /printers/sample {printerKey,kind}`
Layout JSON: `{paper:'A4|A5|A3|Letter|Legal|custom|roll',paperWidthMm,paperHeightMm,orientation,labelWidthMm,labelHeightMm,marginTopMm,marginBottomMm,marginLeftMm,marginRightMm,gapXMm,gapYMm,columns?,rows?,rotation,border,paddingMm,show:{name,sku,nfs,barcodeText,price,variant,logo},header,footer,scale100}`

## Roadmap
P2 code engine+DB → P3/P4/P5 UI+bulk+print center → P6 bridge → P7 queue → P8 PDF → P9 history → P11 i18n → P12 tests/perf. Reports 25–32.
