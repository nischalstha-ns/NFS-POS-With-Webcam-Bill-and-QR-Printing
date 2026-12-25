# Phase 3 · Point 16: .bat launcher with OS detection (+ start.sh)

### Point 16: One-click launcher that opens the panel

- **Review:** Existing install paths (`install.sh`, `scripts/quickstart.*` — upstream download channels), compose stack + health surface (`/login` on HOST_PORT, default 1994), low-end profile from point 15.
- **Current Status:** Done. `NFS-POS.bat` (Windows, double-click) and `start.sh` (Linux/macOS) at repo root.
- **Behaviour (both launchers):**
  1. Detect environment: Docker installed? Compose plugin? Docker running? On Windows/macOS, auto-start Docker Desktop and wait up to ~2 minutes; clear step-by-step error + install link if Docker is missing.
  2. Detect low-end hardware: total RAM ≤ 3 GB → automatically adds `docker-compose.lowend.yml` (point 15 profile).
  3. Read `HOST_PORT` from `.env` (default 1994), `docker compose up -d --build` (first run builds images).
  4. Wait for the panel to answer on `http://localhost:<port>/login` (up to ~2 minutes), then open the browser at the panel; print the LAN hint for phones/tablets.
  5. Failure paths pause with the actual error and the exact log command instead of closing silently.
- **Issues Found:**
  1. (Medium, fixed) No daily-use launcher existed — only upstream one-line installers that deliver NodeDR POS, not NFS-POS.
  2. (Low, handled) Windows `set /a` 32-bit overflow on RAM bytes — RAM compared in GB via PowerShell.
- **Root Cause:** Upstream distribution channels don't carry the NFS layer.
- **Corrections Applied:** New `NFS-POS.bat` + `start.sh` (executable bit set); README install table points at them (point 9).
- **Files Modified:** `NFS-POS.bat` (new), `start.sh` (new).
- **Testing:** `bash -n` syntax check; real run in this VM (no Docker) verified the missing-Docker error path with install guidance; stubbed-`docker`/`curl`/`xdg-open` runs verified compose invocation, health wait, browser open, and the low-end branch selecting `-f docker-compose.yml -f docker-compose.lowend.yml`.
- **Test Results:** Partially Verified — start.sh logic tested with stubs; real Docker start NOT TESTED (no Docker in VM); **NFS-POS.bat NOT TESTED on Windows** (no Windows here) — logic reviewed line-by-line only. Owner steps: on the shop Windows PC with Docker Desktop installed, double-click `NFS-POS.bat`; confirm panel opens at http://localhost:1994; repeat with Docker Desktop closed (it should auto-start); if the PC has ≤3 GB RAM confirm the low-end message appears.
- **Remaining Issues:** First run still needs internet to pull base images/build (inherent to Docker; daily use is offline). No desktop shortcut/installer creation — the .bat is the entry point.
- **Final Assessment:** Complete with Windows execution explicitly NOT TESTED and owner check steps above.
