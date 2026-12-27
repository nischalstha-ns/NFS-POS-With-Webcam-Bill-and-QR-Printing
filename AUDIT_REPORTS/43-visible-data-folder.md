# 43 — Visible data folder (./data bind mount)

Date: 2026-12-27. Request: shop data must save in a visible `data/` folder
inside the project folder, accessible without digging into Docker volumes.
Status: PASSED (stub/YAML tests); real Docker run NOT TESTED (no Docker in
this VM — owner device is final proof).

## Change

- `docker-compose.yml`: backend volume `data:/app/data` (named volume)
  replaced with bind mount `./data:/app/data`; top-level `data` volume
  removed (`caddy_data` unchanged). `docker-compose.lowend.yml` is an
  override with no volumes, so it inherits the bind mount.
- Exact new location: `<project>/data/` containing `pos.db`,
  `.jwt-secret`, `product-images/`, `payment-qr/`, `signatures/`,
  `display-key`. Backup = copy the folder; restore = replace it while
  stopped; reset = delete/rename it. `docker compose down -v` no longer
  deletes shop data.
- Permissions: backend image gains `backend/docker-entrypoint.sh` +
  `su-exec`. When `NFS_POS_UID`/`NFS_POS_GID` are set (start.sh writes the
  host user's ids into `.env` once, fresh and existing installs), the
  entrypoint chowns `/app/data` to them and drops privileges, so files in
  `./data` stay owned by the shop user, not root. Unset/0/invalid keeps
  historical root behaviour (Windows Docker Desktop, CasaOS, deb).
- `.gitignore`: `data/*` ignored except `data/.gitkeep` (added), so
  `pos.db`/secrets can never be committed.

## Safe migration for existing shops

`scripts/migrate-data-volume.sh`, called by `start.sh` and `install.sh`
before `compose up`; equivalent block in `NFS-POS.bat`. Quickstart flows
delegate to those launchers, so they inherit it. Behaviour:

1. `./data/pos.db` exists → no-op, never overwritten (idempotent).
2. `./data` holds other files but no `pos.db` → warning, untouched.
3. Else search old volumes (`<folder>_data`, `nfs-pos_data`,
   `nodedr-pos_data`, plus any volume labelled
   `com.docker.compose.volume=data`) for one containing `pos.db`; stop a
   running old backend container first (consistent SQLite copy), copy the
   whole volume into `./data`, chown to the host user, verify
   `./data/pos.db` exists or fail loudly. Old volume kept untouched as
   fallback; launcher prints the `docker volume rm` command for later.
4. No old volume → fresh empty `./data`.

Nischal's existing Linux install: `git pull`, then `bash start.sh` (or
re-run the quickstart). It detects the volume (his clone folder is
`nfs-pos`, so `nfs-pos_data`), copies into `nfs-pos/data/`, starts the
stack. Verify products/login, keep the volume a few days, then optionally
`docker volume rm nfs-pos_data`.

## CasaOS / deb / updater

- CasaOS: unchanged — already bind-mounts `/DATA/AppData/$AppID/data`
  (visible, platform convention). It uses the published image; the new
  entrypoint is a no-op there (no UID env).
- deb: unchanged — systemd package with compose in `/usr/lib/nfs-pos`,
  data in the `nfs-pos_data` volume. A visible-folder move there means a
  `/var/lib/nfs-pos` convention + postinst migration; separate decision,
  not silently changed.
- Updater: recreates containers from inspected config (bind mount and env
  preserved); comment updated. No code change needed.

## Tests executed

- `scripts/test-data-migration.sh` (new, stub docker): 5/5 PASS —
  volume→./data copy incl. secret/subfolders, re-run no-overwrite,
  existing ./data untouched, fresh install, non-empty ./data untouched.
- Compose YAML parse + assertions (bind mount present, `data` volume
  gone, `caddy_data` kept, UID env, lowend inherits): PASS.
  `docker compose config` NOT TESTED — no Docker in this VM.
- Entrypoint branch test (stub id/su-exec/chown): UID set → chown +
  su-exec; unset/garbage → plain exec. PASS.
- `bash -n` on start.sh/install.sh/migration/entrypoint: PASS.
- Backend regression `npm test`: only failure is the pre-existing VM
  fake-IP desktop-process test (environmental, same as reports 40–42).
- NOT TESTED: real Docker bind mount + migration on Linux/Windows/macOS,
  direct-USB printing as non-root (device-node permissions may require
  root on some hosts — if printing breaks, remove NFS_POS_UID/GID from
  .env to revert to root), Docker Desktop file-sharing performance.

## Risks

- Deleting/moving the project folder now deletes/moves shop data with it —
  documented in README backup/reset sections.
- Bind-mounted SQLite on Docker Desktop (Windows/macOS) can be slower
  than a named volume; acceptable for single-shop load, noted.
- Multiple old volumes with databases: first candidate wins (folder-name
  volume preferred); others untouched.
