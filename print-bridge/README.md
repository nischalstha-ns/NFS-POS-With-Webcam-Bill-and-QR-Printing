# NFS-POS Print Bridge

The NFS-POS backend runs in Docker, and a container cannot see the shop
device's USB/network printers. This bridge is a tiny service that runs **on
the shop device itself** (Linux, macOS or Windows), discovers the real
printers installed there, and submits print jobs to them for NFS-POS.

- Zero dependencies — Node.js ≥ 20 built-ins only. Nothing to `npm install`.
- No fake printers and no simulated success: if discovery or printing fails,
  NFS-POS gets the real error from the operating system.
- Linux/macOS use CUPS (`lpstat`/`lpoptions`/`lp`/`cancel`).
  Windows uses PowerShell (`Get-Printer`/`Get-PrintJob`/`Out-Printer`).

## Install and run

You need Node.js 20 or newer (<https://nodejs.org>). Copy this
`print-bridge/` folder to the shop device (or use it in place from the
NFS-POS checkout), then:

**Linux / macOS**

```sh
cd print-bridge
./start.sh
```

**Windows**

Double-click `start.bat`, or from a terminal:

```bat
cd print-bridge
start.bat
```

At startup the bridge prints its URL and token, for example:

```
NFS-POS print bridge v1.0.0 listening on http://127.0.0.1:1995 (linux)
Bridge token (generated, shown once): 9f2c…(64 hex characters)
```

Keep that window open while printing. `Ctrl+C` stops the bridge. The token
is generated once, saved to `.bridge-token` next to `server.js` (readable
only by your user), and reused on later starts. It is printed only
the first time it is generated; later starts say where it was loaded
from without printing it — read `.bridge-token` if you need it again.
Treat it like a password.

## Connect NFS-POS

Enter the bridge URL and token in NFS-POS (Codes → printer settings), or set
them for the backend with environment variables:

| Setup | `PRINT_BRIDGE_URL` |
| --- | --- |
| Linux, bridge via the compose profile (below) | `http://print-bridge:1995` |
| Windows/macOS, bridge native + backend in Docker on the same device | `http://host.docker.internal:1995` |
| backend and bridge both native on the same device | `http://127.0.0.1:1995` |

Set them in the `.env` next to `docker-compose.yml` (see `.env.example`);
compose passes `PRINT_BRIDGE_URL`/`PRINT_BRIDGE_TOKEN` through to the
backend and maps `host.docker.internal` via `extra_hosts: host-gateway`.
Leaving them empty keeps the in-app Codes → printer settings in charge;
env values win over the UI when set.

### Linux: optional compose profile

On Linux the bridge can run as an optional compose service instead of a
native process. It stays on the internal Docker network (no published
port) and talks to the host's CUPS through the bind-mounted `/run/cups`
socket, so it sees the printers installed on the device:

```sh
# in .env first:
#   PRINT_BRIDGE_URL=http://print-bridge:1995
#   PRINT_BRIDGE_TOKEN=<output of: openssl rand -hex 32>
docker compose --profile print-bridge up -d
```

### Windows: run the bridge natively (no profile)

The compose profile is **Linux-only** — Docker Desktop on Windows has no
CUPS socket to share. On Windows, run `start.bat` natively on the shop PC
(it uses PowerShell/`Out-Printer` against the real Windows printers),
keep that window open, and set
`PRINT_BRIDGE_URL=http://host.docker.internal:1995` plus the bridge token
in `.env` (or enter both in Codes → printer settings). macOS is the same
shape with `./start.sh`.

Notes:

- A native bridge listens on `127.0.0.1` only. Docker Desktop
  (Windows/macOS) routes `host.docker.internal` to the host loopback, so
  the native setup above works there. On **Linux**, `host-gateway` is the
  Docker bridge IP, not loopback, so a native loopback-only bridge is
  *not* reachable from the backend container — use the compose profile
  above, or start the native bridge with `BRIDGE_HOST=0.0.0.0` and read
  the warning below carefully (token + host firewall then matter).
- If the bridge is not running, NFS-POS shows "bridge not connected" and
  falls back to PDF download / browser print. It never invents printers.

## Configuration (environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `BRIDGE_PORT` | `1995` | Port to listen on. |
| `BRIDGE_HOST` | `127.0.0.1` | Bind address. Overriding this exposes the bridge beyond this device and prints a startup warning — anyone who can reach it and learns the token can print. Only change it if you understand that. |
| `BRIDGE_TOKEN` | *(generated)* | Fixed token instead of the generated `.bridge-token` file. Minimum 16 characters. |

Example (Linux/macOS):

```sh
BRIDGE_PORT=1995 ./start.sh
```

## Security model

- **Localhost only** by default (`127.0.0.1`).
- **Token auth**: every endpoint except `GET /health` requires the
  `x-bridge-token` header, compared in constant time. `/health` returns only
  `{ok, platform, version}`.
- **Origin check**: if a browser sends an `Origin` header it must be a
  `localhost`/`127.0.0.1` origin, so random websites cannot probe the bridge.
  (NFS-POS talks to the bridge from its backend, server-side.)
- **No shell, ever**: OS commands run via `execFile` with fixed argument
  arrays. On Windows the PowerShell scripts are fixed strings and printer
  names/paths/job ids are passed through environment variables, never
  interpolated into the script.
- **Validated payloads**: 25 MB JSON cap, strict base64, PDFs must really
  start with `%PDF-`, copies 1–100, media names checked against what the
  printer reports, and `printerKey` must match a printer the bridge actually
  discovered on this device — arbitrary names are rejected.
- **Raw printing is gated**: `kind: "raw"` (ESC/POS, ZPL, TSPL byte streams)
  is rejected unless the caller explicitly names the allowlisted language.
  Raw bytes go straight to printer firmware, so only configure a language a
  printer really speaks.
- **Temp files**: payloads are written to a random-named file in the OS temp
  directory (mode `0600`) and deleted after submission. Windows PDF printing
  is the exception: the PDF viewer reads the file asynchronously, so it is
  deleted after 10 minutes (stale temp folders are also swept at startup).

## API

All responses are JSON. Errors look like
`{"error": {"code": "...", "message": "..."}}`.

### `GET /health` (no auth)

```json
{"ok": true, "platform": "linux", "version": "1.0.0"}
```

### `GET /printers`

```json
{"printers": [{
  "key": "HP_LaserJet", "name": "HP LaserJet (counter)",
  "model": "HP LaserJet Pro M404", "connection": "usb",
  "isDefault": true, "status": "idle",
  "capabilities": {"mediaSizes": ["A4", "Letter"], "resolutions": ["600dpi"],
                   "color": true, "duplex": true, "label": null}
}]}
```

`key` is the stable identifier to send back as `printerKey`. Anything the OS
does not report is `null` (never guessed); `label` is `true` only when the
name/model clearly indicates a label printer, otherwise `null`.
`connection` is `usb`, `network`, `local` or `null`. `status` is `idle`,
`printing`, `disabled` or `unknown`.

### `POST /print`

```json
{"printerKey": "HP_LaserJet", "kind": "pdf", "dataBase64": "…",
 "copies": 1, "media": "A4"}
```

Raw label/receipt bytes:

```json
{"printerKey": "Zebra_ZD421", "kind": "raw", "language": "zpl",
 "dataBase64": "…", "copies": 2}
```

Returns `{"jobId": "HP_LaserJet-123", "status": "SUBMITTED"}`.
`SUBMITTED` means the OS accepted the job — it is not a promise the paper
came out. On Windows `jobId` is `null` (see limitations) and a `warning`
explains why.

### `POST /test`

`{"printerKey": "HP_LaserJet"}` — prints a small test page (a generated PDF
on Linux/macOS, text via `Out-Printer` on Windows).

### `GET /jobs/:id` and `POST /jobs/:id/cancel`

Job status where the OS supports it: CUPS via `lpstat` (`QUEUED`,
`COMPLETED`, or `UNKNOWN` when the job has left the history — never a
guessed `COMPLETED`), Windows via `Get-PrintJob`, which also needs the
printer: `GET /jobs/7?printerKey=HP%20LaserJet` and
`POST /jobs/7/cancel` with body `{"printerKey": "HP LaserJet"}`.
Cancel returns `{"jobId": "…", "status": "CANCEL_REQUESTED"}`.

## Platform limitations (honest list)

- **Windows PDF printing** uses the shell `PrintTo` verb, which needs a
  default PDF viewer registered for printing (e.g. Adobe Acrobat/Reader or
  Edge set as the default PDF app). The bridge can only report `SUBMITTED`,
  gets no spooler job id back, and cannot control copies or paper size
  through PrintTo — requests with `copies != 1` or a `media` choice are
  rejected with an explanation instead of being silently ignored.
- **Windows raw printing** copies bytes to the printer's share
  `\\localhost\<printer name>`. The printer must be **shared under exactly
  its printer name** (Printer properties → Sharing) for this to work.
- **Windows printer names** with characters other than letters, digits,
  spaces and `- _ . ( ) + [ ]` are listed but refused for printing; rename
  such a printer in Windows settings.
- **Android**: there is no bridge. Use browser print / PDF download from the
  tablet or phone. The bridge must run on the Linux/macOS/Windows device the
  printers are attached to.
- Capabilities are only as complete as the OS reports: e.g. Windows exposes
  only the currently configured paper size, so `mediaSizes` may list one size.

## Troubleshooting

- **NFS-POS says "bridge not connected"** — is the bridge window still open
  on the shop device? Check `http://127.0.0.1:1995/health` in a browser on
  that device. From Docker, confirm the URL is
  `http://host.docker.internal:1995`, not `127.0.0.1` (inside the container
  that is the container itself).
- **401 UNAUTHORIZED** — the token in NFS-POS does not match the one printed
  at bridge startup. Copy it again; if you deleted `.bridge-token`, a new
  token was generated and NFS-POS needs the new one.
- **Printer missing from the list** — the bridge lists what the OS lists.
  Linux/macOS: check `lpstat -p -d`. Windows: check Settings → Printers, or
  `Get-Printer` in PowerShell. Add/fix the printer in the OS first.
- **Windows PDF does nothing** — install/set a default PDF viewer that
  supports printing, then use the test page to confirm.
- **Windows raw fails** — share the printer under exactly its printer name
  and make sure the name has no special characters.
- **Port already in use** — another bridge (or app) is on 1995. Stop it, or
  start with `BRIDGE_PORT=1996` and update the NFS-POS URL to match.

## Tests

```sh
cd print-bridge
node --test
```

Tests stub all OS command execution (no real printer/CUPS/PowerShell needed)
and cover the CUPS/PowerShell output parsers, auth, origin checks, the
raw-language gate, printer validation and the HTTP API shape.
