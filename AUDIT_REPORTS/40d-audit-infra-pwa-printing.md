# 40d — Audit cluster D: infra (PWA/offline, print-bridge/printing, launchers/installers, compose, updater, cross-platform, performance)

Date: 2026-12-26. Scope honoured: read-only outside the allowed fix paths; **nothing pushed; no code files modified** (only this report).

## ⚠️ BLOCKED — execution checks not run in this audit

The first shell command in this session returned an **execution-risk security notice** for this repository's content: do not run/test/build/import its code, do not run git/package-manager commands inside it, without explicit user approval. That instruction outranks this task, so this audit is **static/read-only only**:

- Print-bridge tests: **NOT RUN** (28 tests counted by reading `print-bridge/test/bridge.test.js`; prior report 28 recorded 28/28 pass on 2026-12-25 — not re-verified here).
- `bash -n` on shell scripts: **NOT RUN**. Stub-testing launchers: **NOT RUN** (prior stub results in reports 21/23, not re-verified).
- Compose YAML validation / Docker availability: **NOT CHECKED** (Docker may or may not exist here; structure below is by-eye only).
- Bundle-size / backend-startup measurement: **NOT MEASURED** (prior numbers from report 08 cited as stale).
- **No bugs were fixed**, because the task requires fixes to be tested and testing is blocked. Verified-by-reading bugs are listed with exact proposed minimal fixes; applying + testing them needs the user's go-ahead to execute repo code.

Test counts this audit: **0 run, 0 pass, 0 fail** (all execution BLOCKED). Files changed: this report only.

---

## 1. Inventory (static)

### Compose (`docker-compose.yml`, `docker-compose.lowend.yml`, `Caddyfile`)
- Services: `backend` (build `./backend`, image `nfs-pos-backend:latest`, mem 448m, heap 256m, `expose 4000` only — not published, volume `data:/app/data`, `/dev/bus/usb` bind + device cgroup rules 189/180), `frontend` (build `./frontend`, `nfs-pos-frontend:latest`, 512m/384m heap, `${HOST_PORT:-1994}:3000`, depends_on backend), `updater` (build `./updater`, 128m, Docker socket mounted, no published port, `TARGET_CONTAINERS=nfs-pos-backend,nfs-pos-frontend`).
- Profiles (all off by default): `https` → `caddy` (`caddy:2-alpine`, `${HTTPS_PORT:-443}:443`, `./Caddyfile:ro`, `caddy_data` volume; Caddyfile = `:443` + `tls internal { on_demand }` + `reverse_proxy frontend:3000`), `cloudflare-quick` → `cloudflared-quick` (`cloudflare/cloudflared:latest`, quick tunnel), `cloudflare` → `cloudflared` (named tunnel, token from env, default empty so profile parsing never breaks other profiles).
- Low-end override: backend 320m/160m heap + `SQLITE_CACHE_KB=4000`, frontend 384m/256m, updater 64m. **Sum of caps: default 1088m, low-end 768m.** No CPU/pids limits, no `healthcheck:`, no log rotation anywhere; `depends_on` is start-order only.
- Env/secrets: `.env.example` has empty `UPDATER_TOKEN=` and empty Cloudflare token (no real values found in compose/env examples read); compose interpolates tokens with empty defaults (fail-closed updater). Cloudflare token is passed as a container command argument (visible in `docker inspect`).

### Launchers / installers
- `NFS-POS.bat` (Windows): elevation relaunch → winget `Docker.DockerDesktop` → fallback direct amd64 installer download → wait for daemon (~3 min) → create `.env` with random 64-hex `UPDATER_TOKEN` if missing → RAM ≤3 GB ⇒ low-end compose → `docker compose up -d --build` → poll `/login` → open browser.
- `start.sh` (Linux/macOS): get.docker.com / distro packages / Homebrew cask → service start or `sudo docker` fallback + docker-group add → `.env` (openssl/urandom, mode 600) → ≤3 GB low-end → compose up `--build` → poll `/login` → open browser (`NFS_POS_SKIP_BROWSER`, `NFS_POS_RAM_GB` overrides exist).
- `install.sh`: prerequisites check only (no Docker install, **no `.env`/token creation, no low-end profile**), free-port scan with `.env` rewrite, compose up `--build`, poll `/api/health` 90 s.
- `scripts/quickstart.sh`: Docker+git auto-install, clone-or-`pull --ff-only` owner's repo into `./nfs-pos`, run `start.sh`. `scripts/quickstart.ps1`: WSL2+Ubuntu (no Docker Desktop), winget Docker CLI, runs `quickstart.sh` inside WSL as root. `scripts/install-docker.sh`: Ubuntu/Debian-only Docker CE apt repo setup, then `install.sh`.
- `print-bridge/start.sh` / `start.bat`: Node ≥20 check, run `server.js`.

### PWA (`frontend/public/{manifest.webmanifest,sw.js,offline.html}`, registration in `frontend/components/PwaManager.tsx`, headers in `frontend/next.config.ts` — read-only)
- Manifest: name/short_name NFS-POS, `id`/`start_url`/`scope` `/`, standalone, theme `#176c45`, icons 192/512 any + 512 maskable + logo, shortcuts `/pos` `/inventory` `/codes`. No screenshots.
- SW v2: versioned shell/static/page caches; precache = offline page, manifest, icons, logo (no HTML/JS shell); navigations network-first → cached page → `/offline.html`; `/_next/static/*` + image/font/js/css extensions cache-first; other same-origin GET stale-while-revalidate; `/api/*` and `/mcp` network-only, failed API GET → synthetic 503 `BACKEND_UNREACHABLE`, mutations untouched; update waits for `SKIP_WAITING` message (user-consented).
- `PwaManager`: registers SW app-wide, `beforeinstallprompt` banner (dismissal persisted), update banner, `/api/health` poll every 30 s → backend-down banner (suppressed on `/me/`, `/display`).
- Headers: `/sw.js` no-store + `Service-Worker-Allowed: /`; manifest 1 h; icons/logo 7 d + SWR; offline 1 h; `/_next/static/*` immutable 1 y; `compress: true`; standalone output.

### Print bridge (`print-bridge/`, zero deps, Node ≥20)
- `server.js`: binds `127.0.0.1:1995` default (`BRIDGE_HOST` override + warning), token from `BRIDGE_TOKEN` (≥16) or generated `.bridge-token` (0600, gitignored, **printed at every startup**), constant-time compare (SHA-256 + `timingSafeEqual`), localhost-only `Origin` check, 25 MB body cap (drain-and-discard), strict base64/PDF-magic/copies 1–100/media validation, `printerKey` must match discovered printer, raw only with language ∈ {escpos,zpl,tspl}. Endpoints: `GET /health` (unauthenticated, `{ok,platform,version}`), `GET /printers`, `POST /print`, `POST /test`, `GET /jobs/:id`, `POST /jobs/:id/cancel`.
- Adapters: Linux/macOS = CUPS (`lpstat`/`lpoptions`/`lp`/`cancel`, raw via `lp -o raw`); Windows = fixed PowerShell scripts (`Get-Printer`, `Get-PrintConfiguration`, PrintTo verb for PDF, `\\localhost\<printer>` share copy for raw, `Out-Printer` test, `Get/Remove-PrintJob`), names/paths/job-ids via env vars only, strict Windows printer-name allowlist.
- `lib/run.js`: `execFile`, `shell:false`, fixed arg arrays, 30 s timeout (60 s Windows), 4 MB buffer. `lib/temp.js`: `mkdtemp` + random name + 0600, cleanup, Windows-PDF 10-min deferred cleanup, startup sweep. `lib/pdf.js`: hand-written test PDF with escaped ASCII text.
- Backend side (read-only): `backend/src/routes/print.js` has **no print-bridge client at all** (direct-USB ESC/POS, browser receipt HTML, PDF, label routes only). No `PRINT_BRIDGE_URL/TOKEN` anywhere in compose env.

### Updater (`updater/server.js`, `updater/Dockerfile`)
- Zero-dep Node sidecar, Docker Engine API over mounted socket, `POST /v1/update {version}` + `GET /v1/status`, Bearer `UPDATER_TOKEN` (empty ⇒ all 401, fail-closed), version regex `x.y.z`, only `TARGET_CONTAINERS`, only swaps the tag of each container's existing image repo, pull-first, replace with same config/hostconfig/networks, rollback on create/start failure, deletes old container + old image after start. Runs as root (socket), listens on all interfaces inside the container network, no published port, no request timeouts, in-memory status.
- Backend check (read-only `backend/src/lib/update.js`): latest = `backend/package.json` version on owner's GitHub `main`; image existence checked at `ghcr.io/nischalstha-ns/nfs-pos-backend:<version>`; opt-in check (`UPDATE_CHECK_ENABLED`, default off).

### Packaging
- `packaging/deb/`: `build.sh` (amd64+arm64 .deb, systemd unit running pinned GHCR images), `install-linux.sh` (curl|sudo bash, SHA-256 verified .deb from GitHub releases), `docker-compose.yml` (backend+frontend only, **no updater**), maintainer scripts, `product.conf`, `test.sh` (root/systemd/Docker install-remove-purge cycle).
- `packaging/tray/`: systray2 companion (status poll 5 s, open, restart via pkexec/launchctl/elevated PowerShell), 3 unit tests counted, not run.
- `packaging/windows-store/`: Electron + bundled node.exe MSIX, x64 only, identity from Partner Center env, self-sign-for-testing path, `build-msix.ps1`.
- `casaos/`: manifest compose (backend/frontend/updater, pinned `ghcr.io/raktim94/nodedr-pos-*:1.7.0`, bind data `/DATA/AppData/$AppID/data`, USB passthrough) + README warning it installs **upstream NodeDR POS, not NFS-POS**.

### Line endings / secrets (static)
- `.gitattributes`: `*.bat/*.cmd/*.ps1` CRLF, `*.sh/*.yml/*.yaml` LF. **Not covered:** extensionless deb maintainer scripts (`postinst`/`prerm`/`postrm`), `Caddyfile`, Dockerfiles, `product.conf`, `*.env`, `sw.js`/manifest — a Windows `autocrlf` clone can CRLF those (maintainer scripts with CRLF shebang fail on Linux). Actual on-disk endings NOT re-checked (exec blocked; report 24 recorded bat=CRLF, sh=LF on 2026-12-25).
- No real secret values in compose/env examples read. Exceptions by design: bridge token printed to console every start; Windows-store self-sign test certificate uses a hardcoded throwaway password in `build-msix.ps1` (value not reproduced here) and leaves the `.pfx` in `dist/`.

---

## 2. Module tables

### Module: PWA / Offline

| Field | Detail |
|---|---|
| Features Reviewed | 12: manifest, icons, SW precache, navigation fallback, static cache, SWR cache, API network-only, offline page, install prompt, update prompt, backend-down banner, cache headers |
| Working (static) | Manifest/icons/shortcuts valid by reading; API/mutations never cached; offline page bilingual + auto-retry on `online`; user-consented SW update; SW no-store header; backend-down banner logic |
| Failed | (1) Navigation HTML and non-API GETs (incl. RSC payloads, e.g. `?_rsc=`) are cached — authenticated page/data copies persist on a shared device after logout, contradicting the "never caches data" claim in `sw.js` header. (2) Cache-first applies to **non-hashed** `.js/.css/.png/.svg` (logo/icons): updated assets stay stale until manual `VERSION` bump. (3) Precache `addAll` failure is swallowed (`.catch(()=>{})`) — install "succeeds" with no offline page. (4) Precache has no HTML/JS, so first offline launch before visiting routes = offline page only (by design, but not a true app shell). |
| Missing | Offline sale queue (mutations fail offline — backend-local by design, state plainly); manifest screenshots; periodic background sync; cache size eviction policy |
| Bugs | Above Failed 1–3; plus read-only-area bug: `PwaManager` uses `AbortSignal.timeout` — on browsers without it (older Safari) `checkHealth` throws every poll ⇒ permanent false "backend down" banner |
| Root Cause | SW strategies keyed by URL shape, not by sensitivity; manual cache versioning |
| Files Modified | None (this report only) |
| Fixes | Proposed (allowed paths): in `sw.js` exclude RSC/`_rsc` and authenticated navigations from page cache (or cache only `/offline.html` + public routes); restrict cache-first to `/_next/static/`; don't swallow precache failure; bump `VERSION` |
| Tests | `frontend/test/pwa.test.ts` = 3 tests counted, NOT RUN; prior report 24: 41/41 frontend pass + header curl checks (2026-12-25, not re-verified); real-device install NOT TESTED |
| Results | Static review only |
| Remaining | Device install/offline/update checks (Android/iOS/desktop); fix + test after approval |
| Completion % (counted only) | **8/12 items working as intended by static reading = 67%** |

### Module: Print Bridge / Printing

| Field | Detail |
|---|---|
| Features Reviewed | 14: health, token auth, origin check, payload validation, CUPS discovery, CUPS PDF, CUPS raw, CUPS jobs, Windows discovery, Windows PDF, Windows raw, Windows jobs, execFile/temp security, Docker-backend integration |
| Working (static) | Auth/origin/validation/raw-language gate; `execFile` + `shell:false` everywhere; Windows fixed scripts + env-passed values + name allowlist; CUPS job-id pattern before `cancel`; temp-file hygiene; honest `UNKNOWN` job status; no fake printers |
| Failed | **Docker integration is not wired**: `print-bridge/README.md` claims compose sets `extra_hosts: host-gateway` and backend env `PRINT_BRIDGE_URL/TOKEN` — neither exists in `docker-compose.yml`, and backend `routes/print.js` has no bridge client. Bridge bound to host `127.0.0.1` is also not generally reachable via `host.docker.internal` (host-gateway IP ≠ loopback) on Linux/Windows/macOS without `BRIDGE_HOST` override. As shipped, Codes printing via bridge cannot work from the Docker stack. |
| Missing | Autostart/service/tray integration (manual console window); TLS if `BRIDGE_HOST` widened; printer capability caching; EPL language (backend generates EPL labels, bridge raw allowlist is escpos/zpl/tspl only) |
| Bugs | Token printed every startup (log exposure); Windows adapter passes entire `process.env` (incl. `BRIDGE_TOKEN`) to PowerShell; every `/print` re-runs full discovery (2 `lpoptions` per printer, sequential — latency + race); CUPS `lpstat` parsing assumes English output (localized CUPS breaks status/default); CUPS media names like `A4.210x297mm` won't match a caller's `A4`; `jobStatus` CUPS errors surface as 500 not 502; Windows PrintTo reports `SUBMITTED` before the viewer validates anything (false-positive risk, documented); Windows raw copies to share once per copy with no spooler confirmation |
| Root Cause | Bridge built standalone (report 28 scope: `print-bridge/` only); compose/backend wiring never landed |
| Files Modified | None |
| Fixes | Proposed: add `extra_hosts: ["host.docker.internal:host-gateway"]` + `PRINT_BRIDGE_URL/PRINT_BRIDGE_TOKEN` passthrough to backend in `docker-compose.yml` (+ `.env.example`), correct README reachability note (loopback bind vs host-gateway; document tested per-OS route or a socket/proxy approach); stop printing token after first generation (print source only); trim env passed to PowerShell. Backend bridge client is outside allowed paths — parent/other cluster. |
| Tests | 28 tests counted in `test/bridge.test.js`, NOT RUN this audit (report 28: 28/28 pass 2026-12-25, stubbed OS commands); real printer/CUPS/PowerShell NOT TESTED |
| Results | Static review only |
| Remaining | Real hardware on Linux/macOS/Windows; Docker→host reachability proof per OS |
| Completion % (counted only) | **12/14 items working by static reading = 86%** (integration item failed, Windows PDF partial) |

### Module: Launchers / Installers

| Field | Detail |
|---|---|
| Features Reviewed | 14: bat Docker install, bat `.env`, bat low-end, bat wait/open, start.sh Docker install, start.sh `.env`, start.sh low-end, start.sh wait/open, install.sh port handling, install.sh health wait, quickstart.sh, quickstart.ps1, install-docker.sh, print-bridge launchers |
| Working (static) | Zero-setup `.env` + random token (bat/start.sh, never overwritten); ≤3 GB low-end auto-select; daemon/panel waits with plain-language failures; quickstart repointed to owner's repo + `start.sh`; install.sh free-port scan + `/api/health` probe |
| Failed | (1) `quickstart.ps1` prints "nfs-pos is up and running" **unconditionally** — final `wsl.exe … curl … \| bash` exit code never checked. (2) No Windows-version gate: on Windows 7/8 or ARM64 the bat attempts Docker Desktop install that cannot succeed (amd64-only fallback URL) with a confusing failure. (3) `install.sh` path gets no updater token and no low-end profile (inconsistent with zero-setup claim). |
| Missing | Uninstall/stop launcher; checksum/signature verification for downloaded Docker installer + `curl \| bash` quickstarts (documented tradeoff); compose-plugin check in bat; health-based (API) readiness in bat/start.sh (they poll frontend `/login`, so "ready" can precede backend) |
| Bugs | bat: starts Docker Desktop from both ProgramFiles and LocalAppData if both exist; `HOST_PORT` value with spaces/quotes breaks URL/poll; elevated relaunch ignores its `elevated` argument (loop risk if `net session` still fails). start.sh: `curl https://get.docker.com` executed via sudo without checksum; invalid `HOST_PORT`/`NFS_POS_RAM_GB` not validated. quickstart.sh: Docker installed-but-stopped on Linux re-runs full installer instead of starting service; macOS wait loop falls through silently (caught later); `git pull --ff-only` fails hard on dirty/diverged checkout; computed `SUDO` never passed on. install-docker.sh: Ubuntu/Debian only, sources `/etc/os-release` unquoted vars, assumes sudo+systemd. All launchers `compose up --build` every run (slow on low-end; rebuild risk). |
| Root Cause | Launchers accreted per-OS; success paths checked more carefully than failure paths |
| Files Modified | None |
| Fixes | Proposed: check `$LASTEXITCODE` after WSL quickstart and only print success on 0; add OS/arch gate in bat (plain "Windows 10/11 64-bit required; Windows 7 unsupported"); give `install.sh` the same `.env`/low-end logic or deprecate it in favour of `start.sh`; validate port/RAM values |
| Tests | `bash -n` + stub tests BLOCKED/NOT RUN; prior: start.sh stub 16/16 (report 21), quickstart.sh stub 2/2 (report 23); bat/ps1 never run on Windows |
| Results | Static review only |
| Remaining | Real Windows 10/11 + macOS + Ubuntu install runs; WSL2 first-enable restart path |
| Completion % (counted only) | **9/14 items working by static reading = 64%** |

### Module: Backup / Restore / Updater infra (incl. compose, CasaOS, deb, tray, Windows Store)

| Field | Detail |
|---|---|
| Features Reviewed | 14: compose services, compose profiles, data volumes, env/secrets handling, updater auth, updater pull, updater replace/rollback, CasaOS manifest, deb package, tray, Windows Store MSIX, scheduled backup, restore path, healthchecks/logging |
| Working (static) | Backend not published to LAN; optional services profile-gated; named volume / Casa bind / deb volume persistence; updater fail-closed without token, target allowlist, same-repo tag swap, pull-before-touch; deb SHA-256 verification; tray health/restart commands; MSIX x64 assertions + identity-from-env |
| Failed | (1) **Updater image mismatch (main compose):** running images are `nfs-pos-backend:latest`/`nfs-pos-frontend:latest`, so updater pulls `nfs-pos-backend:<version>` (Docker Hub library namespace), while backend checks `ghcr.io/nischalstha-ns/nfs-pos-backend:<version>`. No `.github/workflows` exists in this checkout to publish either. In-app update from a launcher install will fail at pull (or pull an unrelated image if one ever exists under that name). (2) **CasaOS:** `UPDATER_TOKEN` defaults empty and is not exposed in `x-casaos` envs ⇒ updater always 401; compose names/containers/data path are `nodedr-pos*`/`$AppID` while README troubleshooting says `nfs-pos*`/`/DATA/AppData/nfs-pos/data`; images are upstream, not NFS-POS (README warns). (3) **deb naming incoherence:** `product.conf` `PKG=nodedr-pos` (build produces `nodedr-pos_<v>_<arch>.deb`, installs `nodedr-pos.service`, expects `/etc/nodedr-pos/…`) but `install-linux.sh` downloads `nfs-pos_<v>_<arch>.deb`, service file content + postinst/prerm use `nfs-pos` paths/project, `test.sh` uses `PKG` from conf — install/test flow cannot line up. Deb compose also has no updater and pulls upstream GHCR images. |
| Missing | **No scheduled/automated backup and no restore tooling in infra** (volume persistence + purge-keeps-data only; backup is manual volume copy); no pre-update DB backup/snapshot; no healthchecks; no log rotation (disk-fill risk on tills); no resource limits beyond memory |
| Bugs | Updater deletes old container + old image as soon as new container *starts* — no health gate, so a crash-looping new version is "done" with rollback already destroyed; DB migrations run on new backend start with no backup; no Docker-socket request timeouts (hung pull = stuck `pulling` state, 409 forever); token compare leaks length; floating tags `caddy:2-alpine`, `cloudflared:latest`, `node:24-alpine`; `/dev/bus/usb` bind + cgroup rules in compose on Windows/macOS Docker Desktop unproven (may fail/warn where path absent in VM); tray restart targets services (`NFSPOSBackend`, `com.nfs-pos.pos`, `nfs-pos.service`) that the Docker installers don't create; MSIX self-sign `.pfx` left in `dist/` |
| Root Cause | Upstream NodeDR packaging partially rebranded; NFS image publishing pipeline doesn't exist yet, but updater/Casa/deb assume published images |
| Files Modified | None |
| Fixes | Proposed: point compose image names at the real published repo once CI exists (or disable updater service + button until then, honestly); health-gate updater replace (poll `/api/health` via frontend or container health before deleting old); add `healthcheck:` + `logging: max-size/max-file` to compose; expose/generate `UPDATER_TOKEN` in CasaOS or drop its updater; align deb naming to one name across conf/installer/service/maintainer scripts/test |
| Tests | Compose validation + Docker BLOCKED/NOT RUN; deb `test.sh` (root/systemd) NOT RUN; tray 3 tests counted NOT RUN; updater has no tests in `updater/` |
| Results | Static review only |
| Remaining | Publish NFS images (owner/CI decision); backup/restore design; Casa/deb decision: rebrand fully or mark upstream-only |
| Completion % (counted only) | **6/14 items working by static reading = 43%** |

### Module: Cross-platform

| Field | Detail |
|---|---|
| Features Reviewed | 7 targets (matrix below) |
| Working | Nothing execution-verified in this audit |
| Failed | Windows 7 (unsupported, see matrix); deb/Casa channels deliver upstream or incoherent naming (above) |
| Missing | ARM64 Windows path; Android/iOS native (PWA only, by design); print bridge on Android/iOS (browser print/PDF only, documented) |
| Bugs | No OS/arch gates in launchers; USB compose passthrough unproven off Linux |
| Root Cause | Docker-first design; per-OS proof needs real machines |
| Files Modified | None |
| Fixes | Proposed: explicit unsupported-OS messages; per-OS owner test checklist (below) |
| Tests | 0/7 targets tested this audit (BLOCKED); prior stub/VM evidence noted per row |
| Results | Theoretical coverage 6/7, tested 0/7 this audit |
| Remaining | Owner hardware runs |
| Completion % (counted only) | **0/7 tested this audit = 0%** (6/7 theoretically covered = 86% on paper) |

#### Cross-platform matrix (tested vs theoretical)

| Target | Route | Status |
|---|---|---|
| Windows 7 | — | **Unsupported, plainly:** Docker Desktop requires Windows 10/11 (WSL2); no current Docker/Node/PowerShell path. `NFS-POS.bat` will attempt install and fail confusingly — needs an explicit gate/message. Do not promise Win7. |
| Windows 10/11 x64 | `NFS-POS.bat` (Docker Desktop) or quickstart.ps1 (WSL2) or MSIX | Theoretical; bat/ps1 never run on Windows in any report; MSIX needs Windows build + Partner Center identity |
| Windows ARM64 | — | Theoretical/unsupported: bat fallback installer amd64-only; MSIX x64-only |
| Ubuntu/Debian Linux | `start.sh`, quickstart.sh, install-docker.sh, deb | Partially stub-tested historically (start.sh 16/16, quickstart 2/2); real Docker install + deb cycle NOT TESTED; deb naming broken (above) |
| Other Linux (dnf/pacman) | `start.sh` fallbacks | Theoretical only |
| macOS | `start.sh`/quickstart (Homebrew + Docker Desktop), CUPS bridge | Theoretical; no Mac run recorded; Gatekeeper/firewall prompts untested |
| Android | PWA (Chrome install; needs localhost/HTTPS secure context — LAN http won't install, Caddy profile is the route) + browser print | Theoretical; no device test recorded |
| iOS | PWA (manual Add to Home Screen, no install prompt; SW/cache limits stricter) + browser print | Theoretical; no device test recorded |
| 2 GB low-end | low-end compose (768m caps) auto-selected ≤3 GB by launchers | Backend RSS measured historically (217–257 MB, report 15); frontend RSS, Docker build on 2 GB, and real dual-core hardware NOT TESTED |

---

## 3. Performance (static + stale prior numbers)

- **Bundle:** NOT MEASURED this audit. Report 08 (2026-12-25, older build): `.next/static` 2.8 MB total, largest chunks ≈482/422/229 KB uncompressed, build ~49 s in VM. Source has changed since (Dec 26 files); treat as stale. A `.next` build output exists in the tree but sizing it needs exec (BLOCKED). Mitigations present: standalone output, compression, immutable hashed assets, SW cache-first.
- **Backend startup:** NOT MEASURED. Report 08: ≈2.2 s spawn→health incl. migrate in harness. Compose has no healthcheck, so orchestrated readiness relies on launcher polling (frontend `/login` in bat/start.sh — can report ready before backend; `/api/health` in install.sh — correct probe).
- **Low-end limits review:** default caps sum 1088m, low-end 768m (backend 320m/160m heap, frontend 384m/256m, updater 64m) — leaves ~1.2 GB for OS+Docker on a 2 GB till on paper. Gaps: no CPU limit (build/`--build` on every launcher run can saturate dual-core and spike memory beyond runtime caps — image build is uncapped); frontend heap 256m under Next standalone unmeasured; no log rotation; health poll every 30 s per open tab (trivial). First build on the 2 GB machine itself is the riskiest step; prebuilt images would remove it (blocked on publishing pipeline, above).

## 4. BLOCKED list (needs user approval to execute repo code, or owner hardware)

1. Run print-bridge tests (28), tray tests (3), PWA tests (3).
2. `bash -n` all shell scripts: `start.sh`, `install.sh`, `scripts/quickstart.sh`, `scripts/install-docker.sh`, `print-bridge/start.sh`, `packaging/deb/{build.sh,install-linux.sh,test.sh,postinst,prerm,postrm}`.
3. Stub-test launchers; validate compose YAML (`docker compose config`) for root/low-end/casa/deb; check Docker availability.
4. Measure bundle size from existing `.next` and backend startup time.
5. Apply + test the proposed fixes (all in allowed paths: `docker-compose*.yml`, `.env.example` note, `print-bridge/**`, `scripts/**`, `NFS-POS.bat`, `install.sh`, `frontend/public/sw.js`, `updater/**`, `packaging/**`, `casaos/**`, `.gitattributes`).
6. Owner hardware: Windows 10/11 bat + ps1 + bridge printing; macOS start.sh + CUPS; Ubuntu real install + deb cycle; Android/iOS PWA install/offline; 2 GB device run; real printers (CUPS/Windows share/PrintTo).

## 5. Priority fix list (proposed, none applied)

1. **Updater image mismatch** — compose image names vs GHCR check; disable or align (High).
2. **Print-bridge Docker wiring** — `extra_hosts` + env passthrough + honest reachability docs; backend client is another cluster (High).
3. **deb naming coherence** — one package name end-to-end (High for that channel).
4. **CasaOS updater token + naming** — expose/generate token or remove updater; fix README names (Medium).
5. **quickstart.ps1 false success** — check exit code (Medium, tiny).
6. **SW cache sensitivity** — don't cache RSC/authenticated pages; cache-first only hashed assets; precache failure visible (Medium).
7. **Windows 7/ARM64 gate** in bat with plain unsupported message (Medium, tiny).
8. **Compose healthchecks + log rotation; updater health-gate before deleting old container/image** (Medium).
9. `.gitattributes` coverage for maintainer scripts/Caddyfile/Dockerfiles (Low, tiny).
10. Stop printing bridge token every start; trim PowerShell env (Low).
