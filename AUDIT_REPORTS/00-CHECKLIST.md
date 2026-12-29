# NFS-POS Audit — Master Checklist

Persistent progress tracker. Update after every point. Reports live in this folder (`AUDIT_REPORTS/`).

**Project:** NFS-POS-With-Webcam-Bill-and-QR-Printing (NodeDR POS, AGPL-3.0, + NFS layer)
**Phase 1 completed:** 2026-12-25 (read-only; no code executed)
**Phase 1 totals:** 36 points, 53 issues (Critical 1, High 5, Medium 23, Low 24), 0 files modified, 0 tests run.

---

## Phase 1 — Understand first (read-only) ✅ DONE

### A. Project structure → `01-project-structure.md` (8 points, 14 issues)
- [x] 1. Directory architecture
- [x] 2. Frontend structure
- [x] 3. Backend structure
- [x] 4. Dependencies (frontend + backend)
- [x] 5. Unused / duplicate / missing files
- [x] 6. Module relationships and imports
- [x] 7. Configuration and environment files
- [x] 8. Packaging / CasaOS / updater / scripts

### B. Code quality → `02-code-quality.md` (8 points, 16 issues)
- [x] 1. Syntax and logic error scan — **Critical: un-awaited async label page (codes.js:40)**
- [x] 2. Naming and formatting consistency
- [x] 3. Duplicated code
- [x] 4. Modularity / SOLID assessment
- [x] 5. Incomplete / TODO / stub implementations
- [x] 6. NFS layer code quality (nfs.js, nfsLabel.js, codes UI)
- [x] 7. Error handling patterns
- [x] 8. TypeScript strictness

### C. Security → `03-security.md` (9 points, 15 issues)
- [x] 1. SQL injection — pass by inspection
- [x] 2. XSS — no sink; CSP missing
- [x] 3. CSRF posture — SameSite=Lax only
- [x] 4. Authentication and authorization — first-boot window
- [x] 5. API security — webhook SSRF guard missing
- [x] 6. Sensitive data exposure — **High: shared UPDATER_TOKEN committed in public compose files**
- [x] 7. File upload validation
- [x] 8. Dependency vulnerabilities — PARTIALLY VERIFIED (no npm audit yet)
- [x] 9. Docker / compose security — root users, docker.sock updater

### D. Offline verification → `04-offline-check.md` (11 points, 8 issues)
- [x] 1. Core POS workflows offline
- [x] 2. Frontend assets / fonts / CDN / analytics
- [x] 3. Update checks — automatic, points at upstream (must repoint)
- [x] 4. Email and scheduled reports
- [x] 5. Payments / terminals / UPI / WhatsApp
- [x] 6. Product lookup and FX rates
- [x] 7. Sync / hub / webhooks / store integrations
- [x] 8. VERI*FACTU (Spain) — dead subsystem
- [x] 9. Cloudflare tunnel and Caddy profiles
- [x] 10. Install and build-time network needs
- [x] 11. Verdict matrix — core offline YES, absolute claim NO until update check fixed; runtime proof NOT TESTED

---

## Phase 2 — Make it run and prove it ✅ DONE (2026-12-25, owner approved execution)

Reports: `05-build-and-tests.md`, `06-critical-high-fixes.md`, `07-functionality.md`, `08-performance.md`.
Note: report numbering shifted vs original plan (05 build/tests, 06 fixes, 07 functionality+offline, 08 performance); Phase 3 feature reports start at 09.

- [x] Install dependencies (frontend clean; backend via documented workaround — Prisma engine download reset by VM proxy, curl fallback)
- [x] Build frontend (was FAILING: duplicate ScanBarcode import — fixed) + backend boot; 24 routes
- [x] Lint + typecheck (lint was CRASHING on TypeScript 7 — pinned TS 5.9.3; now runs, 9 upstream react-hooks errors + 5 warnings remain documented)
- [x] Run existing tests: backend 107/109 (1 env-only desktop-loopback failure in VM; update test fixed after token change, subset 11/11), frontend 38/38, typecheck pass
- [ ] `npm audit` both sides — NOT TESTED (VM proxy blocks audit endpoint; run on owner machine/CI)
- [x] Fix Phase 1 Critical/High: label-page await ✅, EAN-13 encoder rewritten to spec ✅, ensureCounter transaction ✅, updater token fail-closed per-install ✅, version skew aligned 1.7.0 + update check opt-in ✅
- [x] Extra fixes found by running it: cashier purchasePrice leak (High), codes-page type error, SQLite pragma chain aborting (busy_timeout never applied)
- [x] Add NFS-layer tests (`backend/test/nfs.test.js`, 5 tests: EAN vectors, label HTML, admin-only, cost hiding, backfill idempotence)
- [x] Functionality audit over HTTP: auth/roles, products+NFS, stock, checkout math, returns, customers/dues, search/scan, codes/labels, API keys — 35/35 checks pass
- [x] Offline runtime proof: network-namespace run, external blocked, core flows + frontend all work; update check makes no call by default
- [x] Performance basics: boot ≈2.2s w/ migrate, API 11–69ms, static bundle 2.8MB; 2GB hardware NOT TESTED
- [ ] UI click-testing / webcam / physical printing — NOT TESTED (no browser/printer here; owner device)

## Phase 3 — Features (done 2026-12-25; reports 09–17; NOT pushed — approval needed)

- [x] 09 Rebrand NodeDR POS → NFS-POS (name/logo/README/containers; AGPL + author credit kept; upstream install channels marked) — `09-rebrand.md`
- [x] 10 Nepali language (नेपाली, full 1393-key parity en/es/ne) — `10-nepali-language.md`
- [x] 11 Size/color/custom variants, optional per product, per-variant stock + price override, sale/receipt/stock wired — `11-variants.md`
- [x] 12 Dynamic sidebar NFS QR, admin-only, fresh reserved code per generation, consumed by next product — `12-sidebar-qr.md`
- [x] 13 Exchange highlighted in POS checkout sidebar (pay extra / refund / due summary) — `13-exchange.md`
- [x] 14 Global search: every word (multi-word cross-field incl. variants), products/customers/invoices/suppliers + all 13 sections, cashier-safe — `14-global-search.md`
- [x] 15 Low-end 2 GB/dual-core: heap + container caps, `docker-compose.lowend.yml`, SQLite cache cap, min-requirements doc; backend RSS measured 217→257 MB; real hardware NOT TESTED — `15-low-end.md`
- [x] 16 `NFS-POS.bat` (Windows, OS/Docker/RAM detection, opens panel) + `start.sh` (Linux/macOS); .bat NOT TESTED on Windows — `16-bat-launcher.md`
- [x] 17 Regression: backend 113/114 (1 pre-existing VM-only failure), frontend 38/38, build pass (24 routes) — `17-phase3-regression.md`

## Phase 4 — Final proof ✅ DONE (2026-12-25)

- [x] 18. Final regression: backend 113/114 (1 VM-environmental), frontend 38/38, build + typecheck pass, lint 9/5 pre-existing, HTTP smoke 15/15, offline spot-check — `18-final-regression.md`
- [x] 19. Remaining-issues sweep: 8 quick fixes applied+tested, rest deferred with reasons — `19-remaining-issues.md`
- [x] 20. Documentation audit: README/TUTORIAL/docs/.env.example corrected (upstream channels, opt-in updates, manual update path) — `20-documentation.md`
- [x] `FINAL_AUDIT_REPORT.md`: totals (88 points, 53+3 issues, Critical/High all fixed), security + performance, verified vs NOT TESTED with owner steps, deployment checklist
- [x] `PUSH_MANIFEST.txt`: 149 files vs original commit, secret-scanned clean; push to GitHub only with owner approval

## Follow-up — launcher auto-install (2026-12-25)

- [x] 21. `NFS-POS.bat` + `start.sh` directly install Docker (winget/official installer; get.docker.com + distro fallback; brew cask on macOS), auto-create `.env` with random `UPDATER_TOKEN` (never overwritten), zero manual setup; start.sh stub-tested 16/16, .bat NOT TESTED on Windows — `21-launcher-auto-install.md`

## Follow-up — stock fix, QR to Codes, new logo (2026-12-25)

- [x] 22. Stock update bug fixed: empty `variants: []` no longer wipes plain-product stock to 0; stock-only adjust on variant products refused (409) + per-variant adjust UI; regression test added — `22-stock-qr-logo-fixes.md`
- [x] 23. Dynamic NFS QR removed from sidebar, moved to Codes page (`CodesNfsQr`, admin-only, API unchanged); `SidebarNfsQr.tsx` deleted locally (GitHub deletion pending web UI)
- [x] 24. All logos replaced with owner's NFS monogram (512/180/64 PNGs, favicon, SVG, CasaOS/tray icons); binary upload via GitHub web UI pending; visual check NOT TESTED

## Follow-up — quickstart one-line install on owner's GitHub (2026-12-25)

- [x] 25. `scripts/quickstart.sh` + `quickstart.ps1` repointed from upstream `Raktim94/nodedr-pos` (master) to `nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing` (main); post-clone now runs zero-setup `start.sh` (was `install.sh`, no token/low-end/browser); README one-liners, in-app QuickstartCommand, llms.txt, CasaOS raw URL, install animation repointed; attribution kept; CasaOS/.deb upstream images/releases left (owner publishes none yet, already warned). Stub-tested clone+update+launcher; .ps1 NOT TESTED on Windows — `23-quickstart-own-github.md`

---

## Known NOT TESTED items (owner hardware — see FINAL_AUDIT_REPORT.md)

- Webcam scanning, bill/label printing, USB printer, 2 GB hardware, `NFS-POS.bat` on Windows, Docker Compose runtime, Nepali/UI visual checks.
- Dependency vulnerabilities by tooling (`npm audit` — VM proxy blocks it; run on owner machine/CI).
- WooCommerce/Shopify live-store integrations — explicitly untested upstream; staging required before any use.

## Follow-up — PWA + cross-OS (2026-12-25)

- [x] 26. PWA analysis: manifest was customer-portal ("My receipts"), SW registered only on `/me`, no install/update UI, no theme-color — `24-pwa-and-cross-os.md`
- [x] 27. Caching/secure-context/Vercel analysis: no cache headers; hosted shell failed silently; LAN install needs Caddy HTTPS profile
- [x] 28. PWA core: NFS-POS manifest + maskable icons, SW v2 (shell precache, offline page, /api network-only + 503 JSON, consent-based updates), `PwaManager` install/update/backend-down banners, en/es/ne parity 1403; frontend tests 41/41, build pass; device install NOT TESTED
- [x] 29. Cache headers + compression verified by curl on prod standalone server (SW no-store, static immutable, gzip)
- [x] 30. Backend-local clarity: health-poll banner (also Vercel state), README "Install as an app (PWA)" per-OS steps
- [x] 31. Cross-OS: `.gitattributes` line endings, AGENTS.md branch master→main; real-OS Docker NOT TESTED

## Codes Center — intelligent barcode/QR, history, printing (2026-12-25)
- [x] 32. P1 audit + frozen contracts — `25-codes-audit.md`
- [x] 33. Backend: engine (128/39/EAN13/EAN8/UPC-A/E GTIN-only), lifecycle, queue+idempotency, vector PDF, history+CSV, templates, bridge client, additive migration — `26-codes-backend.md`
- [x] 34. Frontend: 7-tab Codes Center, bulk selection, print center preview, queue/history/printers/templates, +308 i18n keys parity 1711 — `27-codes-frontend.md`
- [x] 35. Print bridge: zero-dep host service, CUPS + Windows adapters, localhost+token, raw-language gate — `28-codes-print-bridge.md`
- [x] 36. Integration + regression: backend 122/123 (1 VM-env), frontend 56/56 + build, bridge 28/28; PDF perf 1000 labels 661ms — `29-codes-final.md`
- [ ] Real printer hardware (Linux/Windows/macOS, thermal/label) — NOT TESTED, owner device

## Smart POS Checkout — automation, scanner, keyboard payment (2026-12-25)
- [x] 37. P1 audit + frozen contracts (state machine, totals, API) — `30-pos-audit.md`
- [x] 38. Backend: checkoutKey idempotency, split tender + InvoicePayment, item discounts, ranked pos-search, NFS/QR scan, additive migration; backend 126/127 (1 VM-env), perf 10k search ≤80ms median — `31-pos-backend.md`
- [x] 39. Frontend libs: checkoutMachine (14-step Enter workflow tested), no-suffix scan flush + duplicate guard, quote/settle mirrors, cart draft, scan beep, i18n parity 1743 — `32-pos-frontend-libs.md`
- [x] 40. POS page integration: full-screen payment review (Enter confirm / Backspace cancel preserving cart), smart search UI, scan feedback, split UI, customer autofill, camera picker, display payment status; frontend 86/86 + tsc + build — `33-pos-final.md`
- [ ] Real scanner/printer/camera hardware + visual check — NOT TESTED, owner device

## Nepal payments — eSewa / FonePay / QR (2026-12-25)
- [x] 41. Admin Settings > Payments: enable/disable eSewa/FonePay/QR, label/account ID/merchant/instructions, merchant QR upload (magic-byte + 800KB, admin+password), warnings for missing QR/account — `34-nepal-payments.md`
- [x] 42. POS: enabled methods shown (disabled hidden), QR+amount+account in payment card + full-screen review, F5/F6/F7 shortcuts, split allocations with per-method QR, cart-draft persistence, cashier-confirmed (no fake gateway)
- [x] 43. Recording: ESEWA/FONEPAY/QR distinct on invoice + InvoicePayment rows, disabled-method checkout guard 400, receipt/PDF labels, analytics/shift byMethod, refund enum; additive migration; i18n parity 1768
- [x] 44. Tests: backend 128/129 (1 VM-env), frontend 91/91 + tsc + build; real eSewa/FonePay app scan NOT TESTED (owner device)

## UPI removal + QR + keyboard accessibility (2026-12-26)
- [x] 45. UPI removed everywhere for new sales (400 server-side, 410 endpoint), Nepal eSewa/FonePay/QR + Cash/Card only, legacy UPI display kept — `35-remove-upi.md`
- [x] 46. Codes top-right QR: reserve + QR dialog — `36-codes-qr-fix.md`
- [x] 47. POS keyboard: search arrows, cart nav, Enter flow, hint — `37-pos-keyboard-accessibility.md`
- [x] 48. Inventory add UX: MRU on top, Enter-Enter autofill last-chosen, hover — `38-inventory-add-ux.md`
- [x] 49. Global keyboard/Enter all sections + shortcut help (?) — `39-global-keyboard-accessibility.md`
- [ ] Real browser/scanner/printer visual check — NOT TESTED, owner device

## Deep system-wide audit (2026-12-26)
- [x] 50. Discovery + inventory — `40-system-audit-discovery.md`
- [x] 51. Backend/security/DB audit + 6 fixes (register race Critical) — `40a-audit-backend-security-db.md`
- [x] 52. Frontend modules audit + 15 fix groups — `40b-audit-frontend-modules.md`
- [x] 53. POS/Codes vertical E2E 68 checks + 6 fixes — `40c-audit-pos-codes-vertical.md`
- [x] 54. Infra/PWA/printing audit (static; execution BLOCKED in cluster) — `40d-audit-infra-pwa-printing.md`
- [x] 55. Final fixes: shift split-cash/refunds, products P2029, quickstart.ps1 exit code; backend 148/149, frontend 155/155, bridge 28/28 — `41-system-audit-final.md`
- [ ] Updater image publishing, print-bridge Docker wiring, shifts UI, real hardware — owner decision/device

## POS step-wise Enter (2026-12-27)
- [x] 56. Enter step-wise 1 Products -> 2 Cart -> 3 Payment -> 4 Confirm; empty-cart Enter hint only, never payment/review; Backspace/Esc back one step; step indicator + per-step hints; frontend 159/159 + tsc + build — `42-pos-stepwise-enter.md`
- [ ] Real browser/scanner check on shop device — NOT TESTED

## Visible data folder (2026-12-27)
- [x] 57. ./data bind mount replaces named volume; entrypoint chown+drop-privileges via NFS_POS_UID/GID; launchers auto-migrate old volume (never overwrite, idempotent); data/ gitignored; backup=copy folder — `43-visible-data-folder.md`
- [ ] Real Docker migration + USB printing as non-root on shop device — NOT TESTED

## POS UI redesign (2026-12-27)
- [x] 58. Three-column POS: center search/cart independent scroll, sticky resizable (drag+keyboard 300-560px) collapsible right checkout sidebar, drawer below lg, collapsible Customer/Exchange/Discount/Payment sections, sticky Grand Total footer, per-user persisted layout; layout only, logic untouched; frontend 167/167 + tsc + build — `44-pos-ui-redesign.md`
- [ ] Real browser visual check desktop/tablet/mobile — NOT TESTED

## Backend connection settings (2026-12-27)
- [x] 59. "Backend not connected" banner removed; AppShell status dot (admin click -> Settings > Backend); new Backend tab: Local/Supabase/Firebase/Custom providers, encrypted masked keys, admin+password save, real server-side Test Connection (ok only on accepted answer, latency+reason), status card with last test; honest offline-first note (cloud config does not move billing DB); backend new tests 5/5, frontend 170/170, i18n parity 1856, tsc+build — `45-backend-connection-settings.md`
- [ ] Live Supabase/Firebase probe with owner keys + real-browser visual check — NOT TESTED, owner device

## POS/inventory photo fixes (2026-12-27)
- [x] 60. Product photo Take photo (getUserMedia capture + fallback) / Select from file; quantity arrows step 1 everywhere (stock, variants, adjust, cart, purchasing, branches; typed decimals still ok); "Supplier name" label (MRU/autofill already); POS header wraps, sidebar capped 34vw, empty state compact; step indicator display removed (Enter flow kept); frontend 175/175, i18n parity 1862, tsc+build — `46-pos-inventory-fixes.md`
- [ ] Real camera capture + laptop visual check — NOT TESTED, owner device

## Fancy clothes bulk entry + auto-save + Easy Mode (2026-12-29)
- [x] 61. Suitability analysis + Fast Bulk Entry grid (matrix size×color, paste/CSV mapping, batch API idempotent, NFS sequential, partial-failure report, labels shortcut); CSV import NFS gap fixed; inventory bulk select/edit, low-stock filter, sort, NFS/size/color search, variant chips; auto-save drafts bulk grid + product form (restore prompt, Saved indicator; POS cart already persisted); Easy Mode सजिलो मोड (per-user toggle, Nepali switch, big targets, tap chips with color dots, photo-first inventory cards); backend 158/159 (pre-existing fake-IP), frontend 185/185, i18n parity 1936, tsc+build — `47-fancy-clothes-bulk-entry.md`
- [ ] Real-browser visual + power-cut restore + low-literacy operator trial on shop device — NOT TESTED

## Full feature analysis (2026-12-29)
- [x] 62. Feature inventory all sections, missing-for-fancy-shop prioritized, unnecessary/bloat with hide-vs-remove verdicts, low-literacy simplicity scores, Phase A/B/C action plan — analysis only, nothing removed — `48-feature-analysis.md`

## Phase A+B (2026-12-29)
- [x] 63. Phase A: Advanced toggle hides Verifactu/masters/Woo-Shopify/API-MCP/email-reports/Spanish/terminal (reversible), Team merged into Settings>Staff, exchange validity setting+enforcement+admin override, dead-stock report 60/90 + CSV/print, customer edit+history, Easy nav ~6-8. Phase B: day-end closing UI, expense entry (drawer toggle, net profit), supplier payable book (FIFO/advance), udharo book + WhatsApp/Viber reminder links. Additive migration; frontend 217/217, backend full suite only pre-existing fake-IP failure, i18n parity 2119, tsc+build — `49-phase-a-b.md`
- [ ] Shop-device visual/operator trial, print, WhatsApp/Viber handoff, migration on existing shop DB — NOT TESTED

## Nepal PAN billing + bigger Codes QR (2026-12-29)
- [x] 64. Settings > Nepal Billing / PAN tab (9-digit PAN, VAT-registered toggle VAT No.=PAN, bill prefix, starting number floor, FY/BS auto display, show-BS toggle, honest IRD note, admin+password save); sequential FY bill numbers gapless in checkout tx (legacy INV- untouched), buyer PAN/address snapshot + POS fields + Rs 10,000 full-invoice rule, HS code snapshot, Nepal format in HTML/thermal PDF/A4/A5/ESC-POS (TAX INVOICE कर बीजक vs PAN बीजक, BS+AD date, taxable/VAT 13% breakup, words EN+Nepali, signature), COPY OF ORIGINAL reprints, admin cancel with reason/stock+balance reversal/number kept/excluded from totals, Sales search by bill no + buyer PAN + cancelled badge; Codes QR presets Small/Medium/Large(default)/XL + mm slider persisted in layout, full-height QR column (50x30 label QR ~7.8mm -> 20.5mm default), 4-module quiet zone, EC Q, module-size warning, preview/browser-print/PDF same formula; additive migration 20270102000000; backend new 8/8, backend full 167/168 (pre-existing desktop fake-IP only), frontend 225/225, i18n parity 2173 — `50-nepal-pan-billing.md`. NOT IRD-approved/listed, CBMS not connected.
- [ ] Shop-device visual, real printer/USB print, phone-camera QR scan, migration on existing shop DB, IRD listing/tax-office permission — NOT TESTED / owner steps. Frontend build type-check currently blocked by unrelated in-progress mobile-scanner locale keys in the tree.

## Wireless mobile camera scanner (2026-12-29)
- [x] 65. Android phone as wireless scanner: POS Mobile scanner panel (pairing QR, editable LAN/https address guidance, expiry countdown, devices+revoke, duplicate-cooldown config), phone page /mobile-scanner (rear camera, QR/EAN13/8/UPC-A/E/Code128/39, continuous, torch/switch/pause/manual, beep+vibrate, last-product card, history, reconnect, disconnect, HTTPS warning), backend dependency-free RFC6455 WebSocket + polling fallback, pairing tokens hashed/expiring/single-use, device sessions 12h revocable, rate limit, duplicate protection, minimal product data to phone (no purchase price/admin APIs), scans into active POS cart via existing handleScan (qty+1 on repeat, unknown error both sides), multiple phones, offline LAN; backend new 22/22, frontend new 16/16 — `51-mobile-scanner.md`
- [ ] Real Android phone + laptop shop Wi-Fi trial (camera/torch/low-light/reconnect/multi-phone), WS-upgrade through Caddy/Next vs polling fallback — NOT TESTED, owner device
- [x] Combined recheck both jobs (PAN billing+QR size point 64 + mobile scanner point 65) before push: backend full suite only pre-existing VM fake-IP desktop.process failure, frontend 241/241, tsc clean (mobileScanner locale keys added, point-64 blocker resolved), production build passes 29 routes incl /mobile-scanner, i18n parity 2239 en/es/ne, fresh-DB prisma migrate deploy all migrations applied, nepal+mobile tests 30/30

## Master bug/UI/feature prompt (2026-12-29)
- [x] 66. Point-by-point audit of BUG-001..020, UI-001..010, RESPONSIVE, SEARCH, INV, CREDIT, SALES, OFFLINE, SEC, REPORT, PERF, FEATURE in 4 areas + integration — `52-master-bug-ui-feature.md` (+ area reports 52-checkout-reliability-duplicates, area3-inventory-credit-sales, 53-security-reports-offline-performance-features). Duplicates fixed (single aria-live last-scanned, drawer/sidebar invisible when closed, branding, keyboard hint, payment method single copy); checkout reliability proven + checkoutKey persisted in draft, cart restore revalidation, discount >100 rejected, empty-cart Continue disabled; POS product grid (category chips, in-stock, sort, cards, quick-access recent/frequent/favorites, responsive 4/3/2/1, keyboard, render cap); stock movement history, per-product/variant low-stock thresholds, physical counting, damaged stock; credit limits/ledger/due dates/overdue/report; hold/resume multiple carts mounted in POS, advanced sales filters, reorder suggestions; manager role, audit log + UI, backup/restore validate-stage-boot-apply, honest offline status, by-cashier/by-product margins/payment reconciliation/inventory valuation reports. Additive migrations 20270103000000 + 20270104000000. Integration fixes: held-cart price field, low-stock filter when no settings row, outdated bulk low-stock assertion. Recheck: frontend 268/268, tsc clean, production build passes, i18n parity 2446 en/es/ne (207 new keys), backend 202/203 (only pre-existing VM fake-IP desktop.process; bulk-entry failure found+fixed in recheck), fresh-DB prisma migrate deploy all applied.
- [ ] Shop-device visual (grid/tablet/mobile), receipt/label print+scan, backup restore across Docker restart, manager/held-cart operator trial — NOT TESTED. Roadmap: bundles, brand field, multi-register registerId, cloud sync, gateway dynamic confirmation, AI forecast.

## Udharo payment method (2026-12-29)
- [x] 67. Explicit Udharo / उधारो payment option (Nischal: "PAYMENT MA UDHARO VANARA XAINA"): button in PaymentStep + checkout sidebar + PaymentReview, F7 shortcut, Easy Mode big button, no-customer plain message + add-customer focus, paid-now optional (0=full due, partial due large + due date + tender selector), credit-limit warning UI + backend 409; backend paymentMethod UDHARO distinct (no migration), customer required 400, overpay rejected, paid-now InvoicePayment under real tender, day-end/reports/shifts exclude due (legacy row-less fallback fixed), sales filter/analytics distinct, cart draft persist, i18n +12 parity 2458; backend new 2/2, frontend new 9/9, recheck frontend 277/277 tsc+build, backend full only pre-existing VM fake-IP desktop.process failure — `54-udharo-payment-method.md`
- [ ] Shop-device visual/Easy Mode operator trial, receipt print — NOT TESTED

## Bill PAN + footer centering (2026-12-29)
- [x] 68. PAN missing fix: valid 9-digit Nepal PAN ⇒ pan mode regardless of gstEnabled left on (Indian PAN stays legacy GST, Spanish vf untouched); seller PAN/VAT line prints in HTML/thermal PDF/A4/A5/ESC-POS whenever configured (old bill sellerPan null falls back to settings, exactly once, GSTIN legacy-only, NIF-only Spanish); checkout snapshots sellerPan whenever configured; PAN-only pricing/quote charges no tax; A4/A5 receiptFooter separate centered full-width bottom line (terms+exchange left), thermal PDF doc.x reset so footer/words truly centered/full-width; no PAN ⇒ no fake PAN + plain Settings Nepal Billing warning + small POS warning, i18n +2 parity 2460; backend new 6/6, backend 210/211 (pre-existing fake-IP only), frontend 277/277, tsc+build — `55-bill-pan-footer.md`
- [ ] Real printer/USB print + shop-device visual check of warnings — NOT TESTED

## POS search/cart layout (2026-12-29)
- [x] 69. Search in product section, cart right side: center = search/barcode card (last-scanned + keyboard hint, suggestions anchored) above ProductGrid; right sidebar = cart section first (lines/qty/discount/remove/keyboard rows), then Customer/Exchange/Discount/Payment, sticky Grand Total footer; mobile drawer cart+checkout; step Enter/scanner/F2-F7/resize/collapse/Easy Mode/hold-resume preserved, single search field; frontend 278/278 (+1 layout order test), tsc clean, build passes, backend only pre-existing VM fake-IP desktop.process failure, no locale change (parity 2460) — `56-pos-search-cart-layout.md`
- [ ] Shop-device visual at laptop resolution — NOT TESTED

## POS payment Enter = full paid (2026-12-29)
- [x] 70. Cash "Customer gave / ग्राहकले दिएको" field (payment step + sidebar, placeholder = grand total, hint empty Enter = full paid): Enter with empty/0 amount auto-fills full payable and advances to Confirm in same press; exact advances change 0, overpay change calculated, underpay stays with shortfall message + "Use Udharo for the rest" button (customer attached) — no silent full-paid/due; review Enter safety net fills+submits empty cash in same press, review shows paid = total + Change 0 (no missing-number dash); FX tender fill/short converted; eSewa/FonePay/QR/Card/Udharo/Split unchanged, Backspace preserves amount; new payment-enter tests 10/10, frontend 288/288, tsc clean, build passes, backend only pre-existing VM fake-IP desktop.process failure, i18n parity 2461 (+1) — `57-payment-enter-full-paid.md`
- [ ] Shop-device visual/keyboard trial — NOT TESTED

## Sidebar Note + Dena Baki (2026-12-29)
- [x] 71. Note / नोट collapsible section in checkout sidebar (badge, 500 chars, Enter newline, Esc to search), auto-save cart draft, saved on invoice (additive migration 20270105000000), printed above Thank You in HTML/thermal/A4-A5/ESC-POS, Sales drawer show + admin/manager edit audited (cashier 403); Udharo book Lina Baki / Dena Baki tabs with totals + net, exchange refund "Dena Baki" option, dena-baki list/pay endpoints (cash pay = shift OUT day-end), WhatsApp inform, ledger dena events net balance; backend new 2/2, full 211/212 (pre-existing VM failure), frontend 293/293, tsc clean, build passes — `58-sidebar-note.md`
- [ ] Shop-device visual/printer trial — NOT TESTED

## Easy Mode language + compact Products search (2026-12-29)
- [x] 72. Easy Mode toggle no longer forces Nepali: removed setLanguage("ne") from EasyModeToggle, language stays as user selected (EN/NE), independent persistence, no auto-switch-back; compact search right-aligned in Products header row (searchNode prop, heading left, search/sort/filter right, wraps small screens), full-width search card + hint line removed (hint = field tooltip), suggestions anchored under field, last-scanned compact; focus/Enter/scanner preserved; frontend 293/293, tsc clean, build passes, backend only pre-existing VM fake-IP desktop.process failure, i18n parity unchanged — `59-easy-mode-language.md`
- [ ] Shop-device visual (Easy Mode toggle + Products header search) — NOT TESTED

## Security check + remaining improvements (2026-12-29)
- [x] 73. Security audit 3 areas static inspection (auth/permissions/secrets, injection/XSS/upload/SSRF/WS/Docker, roadmap verification) — verdict: core sound for onboarded single shop trusted LAN; conditional Critical first-boot takeover if exposed before onboarding; High: cashier bulk data access bypassing reports/customers permissions, stored-secret exfiltration via changed backend-connection/bridge URL without password confirm, backup-restore zip bomb on validate, audit gaps (drawer open etc.), mobile-scanner pairing power + nfsCode leak, session cookie Secure/logout revocation; Medium/Low listed; npm audit NOT RUN. Remaining improvements P0 inventory-recovery guard/updater images/print-bridge Docker wiring/device sweep, P1 brand/password step-up/bundles/alteration/layaway/pagination/bulk photo, P2/P3 roadmap — `60-security-remaining-improvements.md`. NO code changed, fixes pending owner approval (sub-audits stopped at read-only on execution-risk notice).
- [ ] Fix High security items with regression tests + full recheck, then push — pending approval

## Security fixes + POS header layout (2026-12-29)
- [x] 74. Critical+High+feasible Medium per report 60, owner approved: first-admin setup token (log/data file, 403 without, deleted after), cashier reports/customers permission gates + PAN-free export + staff-safe settings, stored-secret new-destination password confirm (backend-connection + Codes bridge), backup zip-bomb caps + validate admin/password, audit drawer/dena-baki/credit/scanner/exports/portal, mobile scanner pairing manager/admin + single-use default + no nfsCode to phone, session Secure-on-HTTPS + logout tokenVersion revoke; Medium CSP/headers, CSRF Origin, WS Origin+caps, SSRF DNS-pinning, ESC/POS sanitization, CSV formula escaping, Docker caps/frontend non-root. POS header sub-buttons right of POS Checkout title bar compact. Recheck backend 229/230 (pre-existing VM failure), frontend 295/295, tsc clean, build passes, parity 2482, fresh migrations pass — `61-security-fixes.md`
- [ ] Docker/HTTPS/printer/shop-device visual verification — NOT TESTED

## Search in product grid + Udharo Continue (2026-12-29)
- [x] 75. Search dropdown overlay removed: typing live-filters ProductGrid cards (name/NFS/SKU/barcode/size/color/category), relevance ranking exact-code>name-prefix>contains>variant>category, first match highlighted on card, arrows/Home/End move highlight skipping out-of-stock, Enter adds highlighted (exact code/variant barcode wins), Esc clears, search overrides category/quick tabs with clear chip, grid no-match empty state + Clear search; scanner/last-scanned/Easy Mode preserved. Udharo Continue fix: Continue in PRODUCT_SEARCH state was a silent no-op (dead button) — now ends search then advances one step; Udharo gate blank/partial paid-now advance with customer, no-customer plain message + customer focus from any Continue, overpaid blocks; frontend 298/298, backend 229/230 (pre-existing VM failure), tsc clean, build passes, parity 2482 — `62-search-in-product-grid.md`
- [ ] Shop-device visual/keyboard trial (search grid + Udharo Continue) — NOT TESTED

## Sticky navbar/sidebar + entity photos + offline face recognition (2026-12-29)
- [x] 76. Sticky app shell: viewport-height root, only main scrolls, desktop+mobile navbar sticky blur, left sidebar sticky full-height independent nav scroll (drawer/bottom-nav unchanged), POS checkout sidebar verified; customer+supplier photos (migration 20270106000000, data/entity-images, take/select photo, avatar+initials in customer list/history/POS/udharo lina+dena/supplier cards/payable, cashier view+create-only, manager/admin change/remove audited); offline face recognition approved: face-api tiny models local-only via scripts/download-face-models.sh sha256-pinned (7.2MB, gitignored, start.sh non-fatal hook, download verified), consent checkbox enroll manager/admin, descriptor AES-256-GCM in CustomerFace, delete/photo-delete cascade, POS Recognize camera throttled, threshold 0.5, candidate card udharo/dena, cashier Confirm never auto-attach, descriptors never in list/export, audit enroll/list/confirm/delete; frontend 309/309, backend 231/232 (pre-existing VM fake-IP desktop.process), tsc clean, build passes, parity 2518 — `63-sticky-navbar-sidebar.md`
- [ ] Shop-device visual + real camera face recognition accuracy + Docker model pickup — NOT TESTED

## Unique unit QR per piece (2026-12-29)
- [x] 77. Unique QR per physical piece (Nischal: every product unique QR in Codes, sold item removed automatically): UnitCode model+migration 20270107000000, code NFS-001-0007 per product sequence never reused, statuses AVAILABLE/SOLD/RETURNED/DAMAGED; Codes > Unit QR tab (totals, search/filter/list, QR preview, select+print batch labels via print queue, mismatch list); existing-stock backfill preview counts then generate (fractional = whole pieces only); auto-generate on product/variant create+stock-up, manual/bulk-edit increase, bulk entry, CSV import, purchase receive, stock-count increase; POS/mobile scan pins exact unit+variant, cart reservation chips (remove releases, draft/held keep), duplicate-in-cart blocked, sold scan 409 "already sold", damaged blocked; checkout scanned units SOLD atomically + label-less quantity FIFO-claims oldest available so sold pieces auto-remove from Available, product NFS/barcode fallback preserved; returns named/FIFO units back RETURNED or DAMAGED, invoice cancel releases, damage mark/restore transitions; reconcile available-vs-stock missing/excess; admin-only Codes endpoints (cashier 403) + audit/CodeHistory; backend new 2/2, frontend new 3/3, frontend full 312/312, backend full only pre-existing VM fake-IP desktop.process failure, tsc clean, build passes, i18n parity 2544 — `64-unique-unit-qr.md`
- [ ] Shop-device visual + real printed unit label scan + owner backfill/print/stick labels — NOT TESTED

## Verification High+Medium fixes (2026-12-29)
- [x] 78. Report 66 High+Medium fixed, owner approved: server pagination/search products/customers/udharo/dena (envelope+total, legacy X-Truncated header, POS/inventory/customers/udharo Showing X of Y + Load more, totals SQL aggregates, seed 2105/505 test); unshifted cash in day-end reconciliation (cashLedger once-only, plain UI note, variance exact); lint PASS (vendored face-api excluded, real 13+8 fixed); audit NFC/terminal/update/share-link/failed step-ups; session 12h plain-HTTP LAN vs 30d HTTPS/localhost + login warning + scanner sessionStorage; export.csv streaming batches; dashboard DB aggregates 90-day bounds; bundle lazy locales/zxing/face (POS initial ~205KiB gzip less, total emitted up slightly, honest); lows dena cap message + supplier cash drawer. Recheck backend 236/237 (pre-existing VM fake-IP), frontend 316/316, lint/tsc/build pass — `67-verification-fixes.md` (+ reports 65/66)
- [ ] Shop-device visual/camera/face/printer trial — NOT TESTED

## Settings 1-hour unlock + PAN receipt + Codes overhaul (2026-12-29)
- [x] 79. Settings password once valid 1 hour (owner ask): server httpOnly unlock JWT bound user+tokenVersion, admin/manager only cashier 403, POST/GET/POST /settings/unlock[/status|/lock] with jti revocation, requireSettingsUnlock on settings/staff/api-keys/integrations/email/FX/terminal/verifactu/hub mutations, password-in-save starts hour, expired 401 SETTINGS_UNLOCK_REQUIRED, UI save-first prompt-only-after-hour + countdown/Lock now, audit unlock/lock/update; refunds/cancel/backup/update/secret-destination still password every time. PAN receipt root cause: PAN never saved (password dialog cancel/fail was silent, partial PAN rejected only inside dialog) — renderers already printed PAN; useSaver error toast, partial-PAN save block, saved-PAN confirmation from server value, POS warning links to Nepal Billing, regression save→checkout→HTML/ESC-POS/thermal/A4/A5/old-bill/legacy-GST all show PAN. Codes: copies 0 silently rounded to 1 backend fixed (exact selected count, all-zero 400, min copies 1, exact-count summary, preview 240 cap removed); scroll traps fixed (.codes-scroll-x overflow-y hidden on all tables/tabbar, PrintCenter nested list/preview traps removed, shell main overscroll-contain removed + touch-pan-y, codes min-w-0); bulk generate panel product/variant/qty chunked progress auto-select + select-all-page/clear, generate returns unitIds. Backend new 2/2, frontend 322/322, tsc/lint/build pass, parity 2564 — `68-settings-password-1hour.md`
- [ ] Shop-device scroll feel + physical PAN bill + label count — NOT TESTED

## Easy exchange by QR scan (2026-12-29)
- [x] 80. Exchange QR scanning (owner ask): bill QR `NFS-BILL:<invoiceNumber>` printed on HTML/thermal-PDF/ESC-POS receipts (not cancelled, not Spanish VERI*FACTU); POST /returns/scan resolves bill QR/JSON/URL payload, unique unit QR (pins bill+line+piece pre-selected), typed invoice number, product barcode/SKU/NFS/variant barcode (candidate bills, single opens directly); returns customer/date/price/returnable (prior returns + queued drafted subtracted)/validity; plain EN/NE errors EXCHANGE_NOT_FOUND/ALREADY_RETURNED/NOT_SOLD/BILL_CANCELLED, expiry reported for admin override at checkout; ReturnPanel scan-first (USB Enter, camera modal, phone-scan toggle routing paired phone to exchange, candidate picker, validity banner, qty/refund/condition Good-Damaged, Enter adds, focus back to scan, duplicate unit blocked); difference pay/refund-cash/dena-baki/udharo settles same bill via checkout with unitCodes+condition, duplicate lines merge, draft persists; backend new 2/2, frontend new 5/5 full 327/327, backend full 240/241 (pre-existing VM fake-IP desktop loopback), tsc/lint/build pass, parity 2580 — `69-exchange-qr-scan.md`
- [ ] Shop-device USB/camera/phone scan + printed bill QR scan — NOT TESTED
