# 29 — Codes Center: Final Integration Report (2026-12-25)

## Phase statuses
| Phase | Status | Evidence |
|---|---|---|
| P1 Audit | PASSED | 25-codes-audit.md |
| P2 Code engine + lifecycle | PASSED | GS1/UPC-E vectors, encoders, regenerate history tests |
| P3 Dashboard UI (7 tabs) | PASSED (static) | tsc 0, build pass; visual NOT TESTED |
| P4 Bulk selection | PASSED (unit/static) | logic tests; cross-page localStorage selection |
| P5 Print Center | PASSED (static) | preview/layout logic tests; physical accuracy NOT TESTED |
| P6 Printer discovery bridge | PASSED (stubbed) | bridge 28/28; real printers NOT TESTED |
| P7 Queue | PASSED | idempotency/cancel/retry/recovery tests |
| P8 PDF engine | PASSED | MediaBox/multi-page/filename tests; perf below |
| P9 History/audit | PASSED | append-only, filters, CSV escaping tests |
| P10 DB migration | PASSED | fresh + upgrade-simulation migrate deploy |
| P11 i18n en/es/ne | PASSED | parity 1711/1711/1711 (+308 keys) |
| P12 Tests/perf | PASSED | counts below |
| Hardware printing (USB/network/thermal/label, Windows/macOS) | NOT TESTED | no printers/OS hardware in VM |
| Micro QR | NOT APPLICABLE | qrcode lib has no Micro QR; standard QR only |
| Android printer discovery | BLOCKED (platform) | browser print/PDF fallback only, documented |

## Integration fixes during final pass
Backend bridge client aligned to real bridge contract (`/health`, `/print {kind,language}`, sample via `/print`, EPL raw honestly rejected — bridge allowlist escpos/zpl/tspl; .epl download still available). Printer merge now carries model/connection/isDefault/status.

## Regression (2026-12-25, this VM)
- Backend full suite: **122/123** (1 pre-existing VM fake-IP loopback failure, environmental).
- Frontend: **56/56**, tsc clean, production build passes (`/codes` route).
- Print bridge: **28/28**.
- Codes-specific: backend 8/8 + nfs 5/5.
- Perf spot-check (vector PDF, both codes, A4 50×30 labels): 100 labels 177ms/74KB; 1,000 labels 661ms/738KB, 0 failures. 10,000-product / 2GB-hardware NOT TESTED.

## Honest limitations
SUBMITTED is the ceiling — never fake COMPLETED. Windows PDF via PrintTo needs default PDF viewer. Rotation 90 within label box may clip non-square. CSV export cap 10,000 rows. Job cap 5,000 labels. Legacy `normalizeEan13` label path untouched (new engine never derives GTIN from NFS id).
