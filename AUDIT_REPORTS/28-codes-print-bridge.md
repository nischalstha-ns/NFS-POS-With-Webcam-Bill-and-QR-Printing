# 28 — Codes Center: Host Print Bridge (2026-12-25)

Status: **IMPLEMENTED — 28/28 tests pass; real-printer / Windows / macOS hardware NOT TESTED**

Scope honoured: only the new `print-bridge/` directory plus this report.
`backend/`, `frontend/` and all other files untouched. Not pushed.

## Why

The backend runs in Docker and cannot see host USB/CUPS/Windows printers
(report 25). The bridge is a zero-dependency Node ≥ 20 service that runs on
the shop device, discovers the real installed printers, and submits jobs.
No fake printers, no simulated success: discovery/submission failures return
the real OS error (verified live in this VM, which has no CUPS:
`GET /printers` → `503 PRINTER_DISCOVERY_FAILED … spawn lpstat ENOENT`).

## Architecture

```
NFS-POS backend (Docker) ── PRINT_BRIDGE_URL=http://host.docker.internal:1995 ──┐
NFS-POS backend (native) ── PRINT_BRIDGE_URL=http://127.0.0.1:1995 ─────────────┤
                                                                                 ▼
                              print-bridge/server.js  (127.0.0.1:1995, token auth)
                                  ├─ adapters/linux.js ─┐
                                  ├─ adapters/macos.js ─┴─ adapters/cups.js
                                  │     lpstat -p -d / -v, lpoptions -p [-l],
                                  │     lp [-o raw] [-o media=…], cancel
                                  └─ adapters/windows.js
                                        powershell.exe fixed scripts, env-passed
                                        names: Get-Printer, Get-PrintConfiguration,
                                        PrintTo (PDF), \\localhost\<printer> (raw),
                                        Out-Printer (test), Get/Remove-PrintJob
```

Adapter command execution is injectable (`createCupsAdapter({run})`,
`createWindowsAdapter({run})`, `createBridge({adapter, token, …})`), which is
how the test suite stubs every OS command. The default runner
(`lib/run.js`) is `execFile` with a fixed argument array, `shell: false`.

## API

| Endpoint | Auth | Result |
| --- | --- | --- |
| `GET /health` | no | `{ok, platform, version}` only |
| `GET /printers` | token | `{printers:[{key,name,model,connection,isDefault,status,capabilities:{mediaSizes,resolutions,color,duplex,label}}]}`; undetectable = `null`, `label:true` only on a clear name/model hint |
| `POST /print` `{printerKey,kind:'pdf'\|'raw',language?,dataBase64,copies?,media?}` | token | `{jobId,status:'SUBMITTED'}` (+`warning` when no job id exists) |
| `POST /test` `{printerKey}` | token | test page: hand-written minimal PDF via `lp` (Linux/macOS), text via `Out-Printer` (Windows) |
| `GET /jobs/:id` (`?printerKey=` on Windows) | token | `QUEUED`/`PRINTING`/`COMPLETED`/`PAUSED`/`ERROR`/`CANCELLED`/`UNKNOWN` — `UNKNOWN`, never a guessed `COMPLETED`, when the job left OS history |
| `POST /jobs/:id/cancel` (`{printerKey}` on Windows) | token | `{jobId,status:'CANCEL_REQUESTED'}` |

Errors are `{error:{code,message}}` with 400/401/403/404/405/413/501/502/503
as appropriate.

## Security

- Binds `127.0.0.1` only; `BRIDGE_HOST` override works but prints a loud
  startup warning. Port `BRIDGE_PORT`, default `1995`.
- Token from `BRIDGE_TOKEN` (≥16 chars enforced) or generated once and
  persisted to `print-bridge/.bridge-token` mode `0600`, printed once at
  startup for entry into NFS-POS. Required as `x-bridge-token` on every
  endpoint except `GET /health`; compared via SHA-256 + `timingSafeEqual`.
- Origin check: an `Origin` header, when present, must be a
  `localhost`/`127.0.0.1`/`::1` origin (foreign origin → 403 even with token).
- 25 MB JSON body cap (413; body is drained-and-discarded so the response is
  still delivered and memory stays bounded), strict base64, PDF payloads must
  start with `%PDF-`, copies integer 1–100, media charset-checked and, when
  the printer reports sizes, must be one of them; media+raw rejected.
- `printerKey` must exactly match a printer discovered on this device before
  any print/test command runs — arbitrary names never reach the OS.
- Raw printing rejected unless `language` ∈ `escpos|zpl|tspl`.
- No shell anywhere: `execFile` fixed argument arrays only. Windows
  PowerShell scripts are frozen constants; printer name / file path / job id
  travel only via `BRIDGE_PRINTER`/`BRIDGE_FILE`/`BRIDGE_JOB_ID` environment
  variables, never string-interpolated (asserted in tests). Windows printer
  names additionally pass a strict character allowlist before any operation.
  CUPS job ids must match `<printer>-<number>` before reaching `cancel`.
- Payload temp files: `mkdtemp` under `os.tmpdir()`, random names, `0600`,
  deleted after submission; Windows PDF temp files are deleted after 10 min
  (the viewer reads asynchronously) and stale temp dirs are swept at startup.
- `.gitignore` inside `print-bridge/` covers `.bridge-token` and temp files.

## Platform limitations (documented in README, enforced in code)

- **Windows PDF**: shell `PrintTo` verb; needs a default PDF viewer
  registered for printing. Reports `SUBMITTED` with `jobId:null` + warning,
  never `COMPLETED`. Copies ≠ 1 or `media` → 400 `UNSUPPORTED_ON_WINDOWS`
  rather than being silently ignored.
- **Windows raw**: copies bytes to `\\localhost\<printer>`; the printer must
  be shared under exactly its printer name. `jobId:null` + warning.
- **Windows jobs**: `Get-PrintJob`/`Remove-PrintJob` are per-printer, so
  status/cancel require `printerKey` (400 `PRINTER_KEY_REQUIRED` without it).
- **Windows capabilities**: `Get-PrintConfiguration` exposes only the
  currently configured paper size, so `mediaSizes` may contain one size;
  resolutions are `null` on Windows.
- **CUPS**: `lpstat` "no destinations" → empty printer list (real state);
  missing CUPS → 503. Per-printer `lpoptions` failures degrade that printer's
  model/capabilities to `null`, never invented values.
- **Android**: no bridge; browser print / PDF fallback only (README states
  this plainly).

## Files (all new)

```
print-bridge/server.js            HTTP server, auth, origin, validation, token mgmt
print-bridge/adapters/cups.js     shared Linux/macOS CUPS adapter + parsers
print-bridge/adapters/linux.js    Linux entry (CUPS)
print-bridge/adapters/macos.js    macOS entry (CUPS)
print-bridge/adapters/windows.js  PowerShell adapter + parsers + fixed scripts
print-bridge/lib/run.js           execFile runner (injectable)
print-bridge/lib/temp.js          private temp files + startup sweep
print-bridge/lib/pdf.js           minimal hand-written test-page PDF
print-bridge/lib/errors.js        BridgeError (status + code)
print-bridge/test/bridge.test.js  node:test suite (28 tests)
print-bridge/start.sh             Linux/macOS launcher (LF, checks Node ≥ 20)
print-bridge/start.bat            Windows launcher (CRLF, checks Node ≥ 20)
print-bridge/README.md            install/run, env vars, security, NFS-POS
                                  connection, Android limitation, troubleshooting
print-bridge/package.json         private, zero dependencies, engines node>=20
print-bridge/.gitignore           .bridge-token + temp files
AUDIT_REPORTS/28-codes-print-bridge.md  (this report)
```

## Tests — 28/28 pass

`cd print-bridge && node --test` (Node v24.22.1 in this VM; no real printer,
CUPS or PowerShell touched — command execution is stubbed):

- CUPS parsers: `lpstat -p -d`/`-v` fixtures (idle/printing/disabled, default,
  no-default), `lpoptions` quoted values, `lpoptions -l` media/color/duplex/
  resolutions incl. mono/no-duplex and empty→null, `lp` job-id parsing.
- CUPS adapter (stubbed runner): full printer shape + capabilities, no
  destinations → `[]`, missing `lpstat` → 503, PDF print exact `lp` args
  (copies/media) + temp-file cleanup, raw `-o raw`, job status
  queued/completed/unknown, cancel args, injection-shaped job ids rejected.
- Windows parsers: `Get-Printer` JSON wrapped/bare-array/single-object/empty,
  `Get-PrintConfiguration` capabilities, printer/job status mapping.
- Windows adapter (stubbed runner): printer shape/default/connection/
  capabilities, PDF `SUBMITTED`+`jobId:null`, copies/media rejected, raw copy
  per copy, strict printer-name validation, test page, job status/cancel
  requiring `printerKey`, and an assertion on every call that the printer
  name never appears inside the fixed PowerShell script.
- Token: env precedence, short env token rejected, generated file is 64-hex
  with mode `0600` and is reused; constant-time compare behaviour; origin
  allowlist incl. `localhost.evil.example.com` rejection.
- HTTP server (real sockets, stub adapter): `/health` shape without auth,
  401 missing/wrong token, 403 foreign origin, PDF happy path with decoded
  buffer reaching the adapter, raw-language gate (missing/`pcl`/`ESC/POS`/
  empty → 400, `zpl` → 200), unknown printer 404, non-PDF/bad base64/bad
  copies/bad media/unsupported media → 400 with nothing reaching the adapter,
  `/test`, job status/cancel passthrough, 413 body cap, 404/405.

Live smoke test in this VM (`BRIDGE_TOKEN=… BRIDGE_PORT=19995 ./start.sh`):
`/health` → `{"ok":true,"platform":"linux","version":"1.0.0"}`; no token →
401; token → 503 `PRINTER_DISCOVERY_FAILED` (no CUPS here — honest failure,
no invented printers); foreign Origin → 403. No `.bridge-token` was created
(env token used).

## NOT TESTED

- Real printers on any OS (no printer/CUPS in this VM): actual CUPS
  discovery output dialects, `lp` submission, media names, raw ESC/POS/ZPL/
  TSPL byte delivery to label/receipt hardware.
- Windows hardware: `Get-Printer`/`Get-PrintConfiguration`/`Get-PrintJob`
  real output shapes, `PrintTo` with a real default PDF viewer, raw copy to a
  real `\\localhost\<printer>` share, `Out-Printer` test page, `start.bat`
  execution (CRLF + Node-version check written but not run on Windows).
- macOS hardware: CUPS dialect differences vs Linux, Gatekeeper/firewall
  prompts.
- Docker → host reachability (`host.docker.internal` routing to the host
  loopback listener) in the shop's actual Docker setup; if that route is
  unavailable the documented fallback is the `BRIDGE_HOST` override with its
  warning, or running the backend natively.
- Long-running behaviour (days of uptime, printer power-cycling mid-job).

## Run commands

Linux/macOS (on the shop device):

```sh
cd print-bridge
./start.sh
# NFS-POS (Docker backend):  PRINT_BRIDGE_URL=http://host.docker.internal:1995
# NFS-POS (native backend):  PRINT_BRIDGE_URL=http://127.0.0.1:1995
# PRINT_BRIDGE_TOKEN=<token printed at bridge startup>
```

Windows (on the shop device): double-click `print-bridge\start.bat`, or

```bat
cd print-bridge
start.bat
```

Tests: `cd print-bridge && node --test` → 28 pass, 0 fail.
