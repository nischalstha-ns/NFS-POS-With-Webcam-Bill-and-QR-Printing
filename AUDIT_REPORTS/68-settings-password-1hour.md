# 68 — Settings password 1-hour grace + PAN receipt + Codes overhaul (2026-12-29)

Owner asks, in order:
1. "IT NEED TO PUT WHILE CHANGE THE SETTING IT NEED TO PUT THE PASSWORD
   IT NEED TO PUT THE TIME THAT EVERY 1 HOUR IF CHANGES IT NEED TO PUT
   OTHER WISE SKIP IT AUTOMATICALLY"
2. "WHY THE PAN NUMBER NOT SHOWING IN THE RECIPT"
3. Codes: Print Center must print as many as selected; scrolling not
   responding in every Codes section ("scroll garna ne melako xaina");
   make bulk code generation easy.

## 1. Settings unlock — password once, valid 1 hour

- Server-side step-up token (`backend/src/middleware/auth.js`):
  `requireSettingsUnlock` replaces per-save password confirm on settings
  mutations: PUT /settings, signature, payment QR, backend connection,
  staff create/edit, API keys, integrations, email reports, FX/terminal,
  VERI*FACTU settings/certificate, hub branches/sync config.
- Unlock is an httpOnly JWT cookie (`nfs_settings_unlock`), exactly
  1 hour, bound to user id + tokenVersion (logout/password change kills
  it), admin/manager only — cashier gets 403 and cannot unlock.
- Endpoints: `POST /api/settings/unlock` (password, rate-limited via the
  existing verifyPassword throttle), `GET /unlock/status`,
  `POST /unlock/lock` (server-side jti revocation = Lock now works even
  if the cookie is replayed).
- Password inside a save request also works and starts the hour.
  Expired/absent unlock → 401 `SETTINGS_UNLOCK_REQUIRED`.
- UI: saves try first (inside the hour: no prompt at all); only on the
  401 does the password dialog appear once, unlock, and retry the save
  (`withSettingsUnlock` in PasswordConfirm). Settings page shows
  "unlocked — N min left" + Lock now, or the locked hint.
- Audit: `settings.unlock`, `settings.lock`, `settings.update` (field
  names only), failed passwords as before.
- Still password-every-time (not settings): refunds/returns, bill
  cancel, backup/restore, app update, stored-secret-to-new-destination
  confirms (backend test, Codes bridge).

## 2. PAN not showing on receipt — root cause

Plain answer: **the PAN was never saved.** Every renderer already prints
`PAN No.: <pan>` whenever `shopSettings.panNumber` is set (HTML thermal,
thermal PDF, A4/A5, ESC/POS; checkout snapshots `sellerPan`; old bills
fall back to current settings; legacy GST flag does not hide it — all
regression-tested now). The shop photo showed the POS warning "PAN not
set", i.e. the stored value was empty. The save path made that easy to
miss: every settings save demanded the password, and cancelling/failing
that dialog saved nothing **silently** (no error toast), and a partial
PAN (<9 digits) was only rejected inside the password dialog.

Fixes:
- 1-hour unlock (above) removes the repeated password friction.
- `useSaver` now shows save errors; success confirms.
- Nepal Billing tab: partial PAN blocks Save with a plain message;
  after saving it confirms "PAN {pan} saved — it will print on every
  bill" using the stored value from the server response.
- POS "PAN not set" warning now links straight to
  Settings > Nepal Billing.
- Regression test: save PAN (no password, inside grace) → checkout →
  HTML + ESC/POS contain `PAN No.: 305123456`, thermal/A4/A5 PDFs
  render, old-bill fallback and legacy-GST mode keep the PAN.

Owner step: update, Settings > Nepal Billing, enter 9-digit PAN, Save,
enter password once — then print a bill; PAN prints on every bill.

## 3. Codes overhaul

### Print exactly as selected
Root cause: frontend allowed copies 0 (totals excluded it) but backend
`Math.max(1, copies)` silently rounded 0 up to 1 — printed more than
selected. Now copies 0 = print none of that item (excluded from job),
all-zero job is a clear 400, PDF expansion is exact, copies input
minimum is 1 (remove button to drop an item), and Print Center shows
"{products} selected × copies = {labels} labels will print" so preview
count = print count. Preview slot cap of 240 removed (was silently
hiding labels on big sheets).

### Scrolling ("scroll garna ne melako xaina")
Root causes fixed together:
- Every Codes table wrapper used `overflow-x-auto`, which makes
  `overflow-y` compute to `auto` too — each wrapper became a nested
  vertical scroll trap swallowing the mouse wheel. New
  `.codes-scroll-x` (overflow-x auto, overflow-y hidden,
  overscroll-behavior-x contain, touch momentum) on all Codes tables
  and the tab bar.
- Print Center selected list was a nested `max-h-96 overflow-y-auto`
  trap and the preview an `overflow-auto` box; both now flow with the
  page scroll.
- Shell `<main>` had `overscroll-contain`, stopping wheel chaining;
  removed, `touch-pan-y` added.
- Codes page/panel `min-w-0` so the wide tab bar/tables cannot stretch
  the page wider than the scroll container.
- Bulk-generate dropdown nested scroll removed.
NOT TESTED: real mouse/touch on the shop device (no browser here);
structure verified by tests, owner to confirm after update.

### Bulk generate easy
Unit QR tab now has "Generate QR in bulk": search product (name/NFS/
SKU), optional size/color variant, quantity (defaults to stock),
Generate — chunked with progress bar for large batches, generated
codes auto-selected, then "Print selected (N)" prints exactly N.
Select-all-on-page checkbox + Clear selection added; search/status
filter already present. Backend generate returns `unitIds` for the
auto-select.

## Recheck evidence

- Backend new `settings-unlock-pan.test.js` 1/1 (blocked no-password,
  wrong password, unlock+status, save PAN inside grace, sell, PAN in
  HTML/ESC-POS/PDFs/old-bill/legacy-GST, lock now, direct-password
  save starts grace, expired token rejected, cashier 403 unlock+save).
- Backend new `codes-print-exact.test.js` 1/1 (3+0 copies = exactly 3
  labels/1 item, all-zero 400, bulk generate 7 unique + ids, print
  selected exactly 4).
- Existing tests updated for grace semantics: sessions,
  audit-backend-security, medium-backend-66 (lock before step-up
  assertions).
- Backend full suite: 236 pass, failures only the 2 grace-semantics
  tests above (fixed, re-run pass) + pre-existing VM
  `desktop.process` loopback failure.
- Frontend 322/322 (new settings-unlock/codes wiring tests 6),
  `tsc --noEmit` clean, lint clean, production build passes,
  i18n parity 2564/2564/2564 en/ne/es.
- NOT TESTED: shop-device scroll feel, real printer label count,
  PAN print on physical bill.
