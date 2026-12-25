# 27 — Codes Center: Frontend (2026-12-25)

Status: **IMPLEMENTED + VERIFIED (static)** — typecheck, unit tests, lint on
touched files, and production build all pass. Visual/runtime behaviour is
**NOT TESTED** (no browser run; backend Codes endpoints were not yet present
in the working tree during this phase — UI is built to the frozen contracts
in `25-codes-audit.md`).

## Scope honoured
- Changed only: `frontend/app/(app)/codes/page.tsx` (rewrite),
  `frontend/components/codes/*` (new), `frontend/lib/locales/{en,es,ne}.ts`
  (added keys), `frontend/test/codes-ui.test.ts` (new), this report.
- No backend/, print-bridge/, other pages/modules touched. No new deps
  (reuses `jsbarcode` + `qrcode`). Not pushed.

## Files
| File | Lines | Purpose |
|---|---:|---|
| `app/(app)/codes/page.tsx` | 226 | Tab shell (7 tabs, arrow-key/Home/End nav, `role=tablist`), admin gate, generate button, selection state persisted to `localStorage` (`nfs-codes-selection-v1`, mount-gated to avoid hydration mismatch) |
| `components/codes/logic.ts` | 563 | Pure types + logic (no React): layout contract type/defaults/normalizer, paper sizes, grid fit, layout validation warnings, mm↔inch, selection totals/label expansion, defensive response normalizers (paged lists, code rows, jobs, history, printers, bridge, templates, settings) |
| `components/codes/shared.tsx` | 449 | Blob download helpers (fetch + credentials + object URL; `lib/api.ts` is JSON-only), `useAsyncData`, loading/error/empty `SectionState`, `Pagination`, `ConfirmModal`, `StatusBadge`, jsbarcode `BarcodePreview`, qrcode `QrPreview`, `LabelArt` (true-mm label artwork), numeric/unit fields |
| `components/codes/LayoutForm.tsx` | 135 | Shared layout editor (paper A4/A5/A3/Letter/Legal/custom/roll, orientation, mm/inch toggle, label/margins/gaps/columns/rows/rotation/border/padding, show-field toggles, header/footer) |
| `components/codes/OverviewTab.tsx` | 272 | Stats from `GET /codes/overview`, recent activity, honest bridge banner (`GET /codes/bridge/status`), `CodesNfsQr` reserve card kept, QR-content + bridge settings form (`GET/PUT /codes/settings`) |
| `components/codes/AllCodesTab.tsx` | 610 | Server pagination, debounced search, status/type/date filters, sort, page-size; table with checkbox, product image (`imageFile`), NFS id, name, SKU, barcode + QR previews, status, last generated/printed; actions view/preview/print/download ZPL/regenerate (confirm modal)/history; detail modal with per-product codes, deactivate/archive/restore, add-code + validate; page vs all-filtered selection clearly distinguished, sticky bulk summary bar |
| `components/codes/PrintCenterTab.tsx` | 656 | Selected list with per-product copies + barcode/QR toggles, bulk copies, totals (unique/labels/est. pages), modes barcode/qr/both/info/full, template picker, live scaled physical preview (page nav, zoom, labels/page, validation warnings, >500-label warning), outputs: Download PDF (POST job → poll progress → GET pdf blob), browser print (`@media print` sheet at true mm, `@page` size, 100% hint), send-to-printer (disabled with honest message when bridge disconnected), calibration PDF; progress bar + cancel (AbortController + job cancel); idempotency key (`crypto.randomUUID`) reused when retrying the identical payload, cleared on success |
| `components/codes/QueueTab.tsx` | 240 | Jobs table (status/progress/output/printer/labels/times), pause/resume/cancel (confirm)/retry/reprint/PDF download, error-details modal, 3s auto-refresh while any job is active |
| `components/codes/HistoryTab.tsx` | 301 | Search/action/status/date filters (+ product filter handed off from All Codes), table, detail modal, CSV export link (with current filters), reprint where `printJobId` present |
| `components/codes/PrintersTab.tsx` | 254 | Bridge status, discovered printers (name/model/connection/default/status/capabilities/last-seen, "Unknown" when unknown — never invented), role + language (`none/escpos/zpl/tspl`) manual override save, refresh, test print + sample barcode/QR, bridge setup instructions (Linux/Windows commands, Android note) when not connected |
| `components/codes/TemplatesTab.tsx` | 240 | Template cards with aspect-true mini preview, create/edit form (name/mode/full layout), duplicate, delete with confirm, "use in print center" handoff |
| `test/codes-ui.test.ts` | 231 | 15 unit/static tests (below) |
| `lib/locales/{en,es,ne}.ts` | +308 keys each | All new strings via `t()`; full parity (1711 keys per locale), es/ne translated |

## Verification evidence (run 2026-12-25, frontend/)
- Baseline before changes: `npx tsc --noEmit` exit 0; `npm test` 41/41 pass.
- After changes: `npx tsc --noEmit` **exit 0, no errors**.
- `npm test`: **56/56 pass, 0 fail** (41 pre-existing + 15 new in
  `codes-ui.test.ts`: grid fit/caps, orientation, layout warnings, unit
  round-trip, selection totals/expansion, layout/paged/row/job/history/
  printer/bridge/template/settings normalizers, idempotency signature,
  en/es/ne key parity + 250+ `codes.*` keys, seven-tab wiring, frozen
  endpoint strings).
- `npx eslint` on all touched files: **exit 0, no problems**.
- Full-repo `npx eslint .`: 13 problems (8 errors, 5 warnings) — **all
  pre-existing** in branches/orders/pos/settings/display/UpdateBanner;
  none in Codes files. Not fixed (out of scope).
- `npm run build`: **passes**; `/codes` route present (dynamic).

## Contract notes / deviations (assumptions where 25 is silent)
The contract freezes endpoints + layout JSON but not response envelopes or
some enum spellings. The UI normalizes defensively; backend should confirm:
1. List envelopes: accepts `{items|products|codes|jobs|history|entries|rows|data,total,page,pageSize,totalPages}` or a bare array.
2. Job create response: accepts `{job:{id}}`, `{id}`, or `{jobId}`.
3. Sort values sent: `newest|oldest|nameAsc|nameDesc|nfsAsc|nfsDesc|lastPrinted`.
4. Mode values sent: `barcode|qr|both|info|full`; output values per contract `pdf|browser|bridge`.
5. Status/type/action filter values are uppercase DB enums (`ACTIVE`, `CODE128`, `PRINTED`, …).
6. Settings: QR toggles read from `qr`/`qrContent`/`qrSettings` or flat
   `includeNfs/includeName/includeSku/includeBarcode/includePrice/includeVariant/includeUrl`;
   PUT sends the full raw object back (unknown fields preserved) with both
   `qr` and `qrContent` set, `bridgeUrl`, and `bridgeToken` only when typed.
   Token is never displayed; only the token-set flag is shown.
7. Printer role values sent: `label|receipt|a4|general` (or `null`);
   language per task: `none|escpos|zpl|tspl`.
8. Overview stats: known keys mapped to labels; unknown numeric fields are
   shown under their own key names rather than guessed meanings.
9. Browser print records a job (`output:"browser"`) first; if that fails it
   warns but still prints (fallback must not depend on job recording).
10. PDF flow polls `GET /codes/jobs/:id` while status is active (90s cap),
    then `GET /codes/jobs/:id/pdf`. Calibration expects
    `POST /codes/calibration.pdf {layout}` to return the PDF body directly.

## NOT TESTED
- Visual layout/responsive rendering in a real browser (no browser run).
- End-to-end flows against the real backend (endpoints not in tree yet):
  overview/list/jobs PDF generation, bridge printing, printer discovery,
  template/history round-trips.
- Browser-print physical accuracy (100% scaling, `@page` handling) on real
  printers; label rotation in preview is a CSS transform (backend PDF is
  authoritative).
- Barcode/QR scannability of previews at small label sizes (warning shown,
  not measured).
- es/ne translation quality beyond parity (machine-authored, needs native review).
