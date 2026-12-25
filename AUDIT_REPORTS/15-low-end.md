# Phase 3 · Point 15: Low-end support (2 GB RAM, dual-core)

### Point 15: Run on 2 GB RAM dual-core (Windows / Linux / app)

- **Review:** Docker Compose services/profiles, Node heap defaults, SQLite pragmas, frontend standalone output, measured backend RSS under load.
- **Current Status:** Done as far as verifiable here; real 2 GB hardware NOT TESTED.
- **Issues Found:**
  1. (Medium, fixed) No memory caps anywhere: Node default heap grows to ~half of system RAM per container; backend+frontend+updater on a 2 GB till could swap/OOM alongside Docker + OS.
  2. (Low, fixed) SQLite page cache unbounded by config (default is small, but not tunable for tiny machines).
  3. (Verified good) Optional heavy services (Caddy, cloudflared x2) already behind compose profiles, off by default; frontend is Next standalone; SQLite WAL + NORMAL sync + busy_timeout already tuned.
- **Root Cause:** Upstream targets a normal mini-PC; no low-end profile existed.
- **Corrections Applied:**
  - `docker-compose.yml`: `mem_limit` + `NODE_OPTIONS=--max-old-space-size` caps with `.env` overrides (backend 448 MB/256 MB heap, frontend 512 MB/384 MB, updater 128 MB).
  - `docker-compose.lowend.yml` (new): tightest profile — backend 320 MB/160 MB heap + 4 MiB SQLite cache, frontend 384 MB/256 MB, updater 64 MB; whole stack ≈ 770 MB.
  - `backend/src/lib/prisma.js`: `PRAGMA cache_size` capped (8 MiB default, `SQLITE_CACHE_KB` to tune).
  - README: minimum-requirements table (2 GB/dual-core/2 GB disk, Windows/Linux/macOS) + low-end start command.
- **Files Modified:** `docker-compose.yml`, `docker-compose.lowend.yml` (new), `backend/src/lib/prisma.js`, `README.md`.
- **Testing:** YAML validity of both compose files; backend booted with `--max-old-space-size=160` against a throwaway DB, RSS measured via /proc: **217 MB after boot, 257 MB after 50 variant products + 30 sales/searches** (this set the 320 MB low-end backend limit — the first draft's 256 MB would have OOM-killed).
- **Test Results:** Partially Verified — memory behaviour measured in this VM; Docker Compose runtime NOT TESTED (no Docker here); real 2 GB dual-core hardware NOT TESTED. Owner steps: on the shop PC run `docker compose -f docker-compose.yml -f docker-compose.lowend.yml up -d`, open the panel, do a few sales, check Task Manager/`docker stats` stays under ~800 MB total and nothing restarts.
- **Remaining Issues:** Frontend (Next standalone) RSS not measured here — budgeted 384 MB in low-end profile; first Docker build on a 2 GB machine will be slow and may need swap (build once on a bigger machine and copy images if so). Windows Store/MSIX packaging is upstream's and does not include the NFS layer.
- **Final Assessment:** Complete with honest limits: caps + profile + measured backend memory fit a 2 GB till on paper; hardware proof is the owner's check above.
