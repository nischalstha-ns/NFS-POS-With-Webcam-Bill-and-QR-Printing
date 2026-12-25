# Point 25: Quickstart one-line install repointed to owner's GitHub

- **Review:** `scripts/quickstart.sh`, `scripts/quickstart.ps1`, post-clone
  flow (`install.sh` vs `start.sh`/`NFS-POS.bat`), and every user-facing
  install instruction referencing upstream (`Raktim94/nodedr-pos`,
  `pos.nodedr.com`) across README, in-app quickstart UI, `llms.txt` files,
  CasaOS README, docs animation. Attribution (LICENSE/NOTICE/README credit)
  excluded by design.
- **Current Status:** Both quickstart scripts cloned upstream
  `https://github.com/Raktim94/nodedr-pos.git` (branch `master` raw URLs),
  so the one-line install delivered upstream NodeDR POS without the NFS
  layer. `quickstart.sh` finished by running `./install.sh`, which builds
  and starts the stack but does **not** create `.env`/`UPDATER_TOKEN`,
  pick the low-end profile, or open the browser — i.e. not the zero-setup
  flow. README's one-command section only showed clone-first commands;
  clone examples still pointed upstream; the in-app `QuickstartCommand`
  component showed upstream raw URLs.
- **Issues Found:**
  1. (High) One-line install installed the wrong product (upstream, no
     NFS codes/Nepali/variants/exchange/search).
  2. (Medium) Post-clone step bypassed the zero-setup launcher, so
     quickstart installs got no per-install `UPDATER_TOKEN` (in-app
     updates fail-closed) and no low-end profile/browser open.
  3. (Medium) User-facing install references (README clone examples,
     in-app quickstart commands, `llms.txt`, CasaOS raw URL, install
     animation) sent users upstream.
- **Root Cause:** Phase 3 rebrand updated names/logos/launcher but missed
  the `scripts/` quickstart pair and scattered install references.
- **Corrections Applied:**
  - `scripts/quickstart.sh`: `REPO_URL` and usage comment now
    `nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing` (`main`);
    clone-or-update into `./nfs-pos` unchanged; final step now runs
    `./start.sh` (zero-setup: Docker re-check, `.env` + random token,
    low-end auto profile, compose up, browser open) instead of
    `./install.sh` (kept as plain alternative, noted in comment).
    Docker/git auto-install behaviour unchanged.
  - `scripts/quickstart.ps1`: usage comment and `$linuxQuickstartUrl`
    now owner's raw `main` URL; WSL2 flow unchanged — it runs the same
    `quickstart.sh` inside WSL2, which now clones owner's repo and runs
    `start.sh`. (`NFS-POS.bat` remains the double-click Windows path.)
  - `README.md`: one-command section now shows the true one-liners
    (below); clone examples repointed to owner's repo with explicit
    `nfs-pos` target dir. Attribution line and upstream-channel warning
    kept.
  - `frontend/components/QuickstartCommand.tsx`: `RAW_BASE` repointed —
    in-app copy-paste commands now install NFS-POS.
  - `llms.txt`, `frontend/public/llms.txt`: repo/doc/install links
    repointed to owner's repo and one-line commands.
  - `casaos/README.md`: raw compose URL repointed to owner's repo
    (manifest still pulls upstream pre-built images — existing warning
    kept, unchanged).
  - `docs/assets/install-animated.svg`: clone text repointed.
  - Deliberately **not** changed: LICENSE/NOTICE/README upstream credit;
    CasaOS/`packaging/deb` upstream image/release references (owner
    publishes no images/.deb releases yet — repointing would break
    them; already warned in README); `package.json` repository fields,
    CITATION/CONTRIBUTING/footer/doc links (attribution/provenance).
- **Files Modified:** `scripts/quickstart.sh`, `scripts/quickstart.ps1`,
  `README.md`, `frontend/components/QuickstartCommand.tsx`, `llms.txt`,
  `frontend/public/llms.txt`, `casaos/README.md`,
  `docs/assets/install-animated.svg`,
  `AUDIT_REPORTS/23-quickstart-own-github.md`,
  `AUDIT_REPORTS/00-CHECKLIST.md`.
- **Testing:**
  - `bash -n scripts/quickstart.sh` — syntax OK.
  - Stub harness (stubbed `docker`/`git` on PATH, temp workdir): run 1
    cloned exactly
    `https://github.com/nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing.git`
    into `nfs-pos` and invoked `./start.sh` inside it; run 2 detected
    existing checkout, `git -C nfs-pos pull --ff-only`, invoked
    `start.sh` again. Both pass.
  - Raw URL paths verified live on GitHub `main` (HTTP 200 for both
    scripts — paths exist; new content goes live on push).
  - `quickstart.ps1`: line-by-line review only — NOT TESTED on Windows.
  - No app logic changed except one frontend string constant; backend/
    frontend suites not re-run (frontend build not re-run for a string
    change — mark PARTIALLY VERIFIED for that file).
- **Test Results:** Partially Verified (sh logic stub-tested; ps1 and
  real Docker install NOT TESTED here).
- **Remaining Issues:** One-liners serve the new scripts only after push
  to `main`. CasaOS/.deb channels still deliver upstream until owner
  publishes own images/releases. Windows one-liner needs a real-PC test
  (WSL2 first-enable restart path).
- **Final Assessment:** Complete pending push. Final one-line commands:

  Linux/macOS:
  ```sh
  curl -fsSL https://raw.githubusercontent.com/nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing/main/scripts/quickstart.sh | bash
  ```
  Windows PowerShell:
  ```powershell
  irm https://raw.githubusercontent.com/nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing/main/scripts/quickstart.ps1 | iex
  ```
