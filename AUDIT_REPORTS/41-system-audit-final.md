# 41 — System-wide audit: final report (2026-12-26)

Discovery: `40-system-audit-discovery.md`. Cluster detail: `40a` backend/security/DB,
`40b` frontend modules, `40c` POS/Codes vertical, `40d` infra/PWA/printing.
Percentages are counted verified/reviewed features only, never assumed.

## Test results actually executed
- Backend suite: **149 tests, 148 pass, 1 fail** — sole failure pre-existing VM
  fake-IP loopback (`desktop.process`); host binding verified honored, test not weakened. BLOCKED environmental.
- Frontend suite: **155/155 pass**, `tsc --noEmit` clean, production build pass (24 routes).
- Print-bridge suite: **28/28 pass**.
- Vertical E2E (fresh temp DB, real HTTP): 68 asserted checks, 63 PASS/5 FAIL pre-fix →
  66 PASS/2 FAIL; both remaining FAILs (shift cash, products P2029) then fixed + regression
  tests 2/2 (`audit-final-fixes.test.js`).
- Security probes: authz matrix (anon/cashier/franchisor/admin), injection, XSS-in-JSON,
  CSV formula defusing, upload magic-bytes/traversal/oversize, headers, alg=none,
  bcrypt-12, secret grep over tracked files clean.
- DB: fresh migrate deploy (45 tables, integrity/FK clean, WAL), upgrade simulation
  5→26 migrations with backup + data survival, concurrency (stock deltas exact,
  oversell all 409, same checkoutKey ×8 → one invoice, stock race exact).
- Performance (2,006 products, medians, shared VM): barcode search 16.3ms, partial
  64.0ms, typo 18.1ms, suggestions 9.3ms, checkout 18.3ms, codes PDF 100 labels 183ms,
  invoice PDF 78ms.

## Module completion (verified/reviewed)
| Module | % | Notes |
|---|---|---|
| Auth/Users/Roles | 87 | register race fixed (was Critical) |
| Dashboard | 100* | code-verified; visual NOT TESTED |
| POS Checkout | high | E2E + state machine; hardware NOT TESTED |
| Inventory/Products/Variants | 100* | perm leak fixed; P2029 list bug fixed |
| Purchasing/Suppliers | 100* | error states fixed |
| Customers | 73 | no edit/history UI |
| Sales/Invoices/Returns/Exchange | 100* | Nepal refund methods added |
| Orders | 88 | collect Cash/Card only |
| Reports/Analytics | 89 | export bugs fixed |
| Shifts | API only | **no UI** despite README claim |
| Codes Center | high | P2029 + job CAS fixed; printer hw NOT TESTED |
| Settings incl. Nepal payments | 100* | static QR offline by design |
| Team | 86 | duplicates Settings→Staff |
| Branches | 88 | no branch-delete UI |
| Warranty | 80 | no list UI |
| Integrations/External/MCP | 57 | live third parties BLOCKED |
| Customer Display/Portal | fixed | AuthGate bounce fixed |
| PWA/Offline | 67 | static count; SW caches authed HTML (risk noted) |
| Print Bridge/Printing | 86 | Docker wiring missing (High) |
| Launchers/Installers | 64 | ps1 false-success fixed; Win7 unsupported |
| Backup/Restore/Updater | 43–56 | image mismatch (High), payment-qr now backed up |
| DB/Data integrity | 83 | migrations/FK/transactions verified |

*100 = all counted features code/test-verified; live browser click-through NOT TESTED (no browser in VM).

## Bugs found & fixed (29 groups, each regression-tested where code changed)
Backend/security (40a): 1 Critical first-boot register race → 5 admins; 2 API-key webhook
secret plaintext → AES-GCM; 3 non-string confirmPassword 500; 4 oversize upload 500→413;
5 masters import silent NULL overwrite + non-atomic; 6 backup dropped `payment-qr/`.
POS/Codes (40c): 7 checkoutKey reuse with different cart silently returned old invoice → 409;
8 loyalty over-burn; 9 line totals 1 paisa off in ~29% carts; 10 codes list P2029 at 2k;
11 print-job transition race; 12 checkout fingerprint omitted fields.
Frontend (40b): 13 AuthGate bounced landing/display; 14 inventory perm leak; 15 customers
perm leak; 16 global search offered forbidden sections; 17 logout left query cache;
18 missing error states masquerading as empty (9 screens); 19 sales refund missing Nepal
methods; 20 orders cancel no confirm; 21 branches false states; 22 reports export breakage;
23 purchasing receive validation; 24 onboarding INR→NPR + Back trap; 25 portal balance
label; 26 dashboard date locale; 27 lint warnings.
Final fixes: 28 shift expectedCash ignored split cash + standalone cash refunds
(new `Return.shiftId`, additive migration); 29 `GET /api/products` 500 past ~1000 products
(chunked variant fetch); 30 quickstart.ps1 false success on WSL failure.

## Unresolved / BLOCKED / recommended
- **High**: updater image mismatch (compose local tags vs GHCR check, no CI workflow) —
  in-app update from launcher install fails at pull. Needs owner decision: publish images or disable updater claim.
- **High**: print-bridge Docker wiring missing (compose extra_hosts/env + backend client);
  bridge itself sound. Needs wiring + real-printer test.
- **High (channel)**: deb naming incoherence; CasaOS updater dead + upstream images.
- Shifts UI missing; customer edit/history, warranty list, branch delete UI missing.
- SW caches authenticated HTML/RSC (shared-device logout residue); no compose
  healthchecks/log rotation; updater deletes old container before health (rollback risk).
- Weak JWT_SECRET accepted; logout no server revocation; sync replay window (idempotent).
- BLOCKED: real printer/scanner/camera, Windows/macOS/Android real devices, 2GB hardware,
  Docker runtime here, live Woo/Shopify/AEAT/SMTP/terminal, `npm audit` offline.
- Cross-platform: **Windows 7 unsupported** (Docker Desktop needs Win10/11 + WSL2) — stated
  plainly; Ubuntu/macOS/Win10-11/Android-iOS PWA theoretical until owner-device test.

## Readiness verdict
Core shop operation (POS, inventory, codes, Nepal payments, sales/returns, offline DB)
is production-ready for local single-shop use, with the fixes above. Not yet ready to
claim: in-app auto-update, Dockerised print-bridge printing, deb/CasaOS channels, shifts UI.
Owner device test (browser flow, scanner, printer, QR scan) remains the final proof.
