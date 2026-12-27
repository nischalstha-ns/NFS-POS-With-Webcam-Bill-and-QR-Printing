#!/usr/bin/env bash
# One-time migration: old Docker named volume -> visible ./data folder.
#
# NFS-POS used to store the shop database in a Docker-managed named volume
# (<project>_data), which is hard to find/back up from the host. It now
# bind-mounts ./data in the project folder instead (see docker-compose.yml).
#
# This script runs before `docker compose up` (start.sh / install.sh call
# it; safe to run by hand too) and:
#   * does nothing if ./data/pos.db already exists (already migrated, or a
#     restore the owner placed there — never overwritten);
#   * otherwise looks for the old named volume, and if it contains a
#     database, copies its whole contents into ./data (stopping the old
#     backend container first so SQLite is not copied mid-write);
#   * otherwise just creates an empty ./data for a fresh install.
# The old volume is left untouched as a fallback; delete it manually once
# the shop is verified running from ./data.
#
# Overrides (used by the stub test): NFS_POS_PROJECT_DIR, DOCKER_BIN.
set -euo pipefail

PROJECT_DIR="${NFS_POS_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DATA_DIR="$PROJECT_DIR/data"
DOCKER_BIN="${DOCKER_BIN:-docker}"
# start.sh may run docker via sudo; it passes that through DOCKER_BIN.
# shellcheck disable=SC2206
DOCKER=($DOCKER_BIN)

say() { echo "[data] $1"; }

mkdir -p "$DATA_DIR"

if [ -f "$DATA_DIR/pos.db" ]; then
  say "Shop data found in ./data (pos.db) - using it as-is."
  exit 0
fi

# Never merge into a ./data that already holds other files (a partial
# restore, say): only an empty folder / lone .gitkeep is safe to fill.
existing="$(ls -A "$DATA_DIR" | grep -vx '.gitkeep' || true)"
if [ -n "$existing" ]; then
  say "WARNING: ./data already contains files but no pos.db - leaving it untouched."
  say "         If your shop data is in the old Docker volume, move those files aside and re-run."
  exit 0
fi

if ! "${DOCKER[@]}" info >/dev/null 2>&1; then
  say "Docker is not reachable, so the old data volume could not be checked."
  say "If this is an existing shop, start Docker and re-run before first launch."
  exit 0
fi

# Candidate old volume names, most specific first. Compose prefixes the
# volume with the project name (the folder name, sanitised), so a clone in
# ./nfs-pos used nfs-pos_data; older/upstream installs used nodedr-pos_data.
project_name="$(basename "$PROJECT_DIR" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]/-/g')"
candidates="${project_name}_data nfs-pos_data nodedr-pos_data"
# Plus any volume Compose labelled as this app's `data` volume.
labelled="$("${DOCKER[@]}" volume ls -q --filter label=com.docker.compose.volume=data 2>/dev/null || true)"
for v in $labelled; do
  case " $candidates " in *" $v "*) ;; *) candidates="$candidates $v" ;; esac
done

# Helper image for inspecting/copying volumes: the backend image if it was
# already built, else alpine (pulled once).
HELPER_IMAGE="alpine:latest"
if "${DOCKER[@]}" image inspect nfs-pos-backend:latest >/dev/null 2>&1; then
  HELPER_IMAGE="nfs-pos-backend:latest"
fi

found=""
for vol in $candidates; do
  "${DOCKER[@]}" volume inspect "$vol" >/dev/null 2>&1 || continue
  if "${DOCKER[@]}" run --rm -v "$vol:/from:ro" "$HELPER_IMAGE" test -f /from/pos.db >/dev/null 2>&1; then
    found="$vol"
    break
  fi
done

if [ -z "$found" ]; then
  say "No previous shop data found - fresh install, data will live in ./data."
  exit 0
fi

say "Found your existing shop data in Docker volume '$found'."
say "Copying it into the visible ./data folder (the volume is kept as a backup)..."

# Stop a still-running old backend so SQLite/WAL is copied consistently.
for c in nfs-pos-backend nodedr-pos-backend; do
  if [ -n "$("${DOCKER[@]}" ps -q -f "name=^/${c}$" 2>/dev/null || true)" ]; then
    say "Stopping the running backend container ($c) for a safe copy..."
    "${DOCKER[@]}" stop "$c" >/dev/null
  fi
done

uid="$(id -u)"; gid="$(id -g)"
"${DOCKER[@]}" run --rm -v "$found:/from:ro" -v "$DATA_DIR:/to" "$HELPER_IMAGE" \
  sh -c "cp -a /from/. /to/ && { chown -R ${uid}:${gid} /to 2>/dev/null || true; }"

if [ -f "$DATA_DIR/pos.db" ]; then
  say "[OK] Shop data copied to ./data - back up by copying that folder."
  say "     Old volume '$found' kept untouched; delete it later with:"
  say "       docker volume rm $found"
else
  echo "[X] Copy from volume '$found' did not produce ./data/pos.db." >&2
  echo "    Your data is still safe in the volume. Check disk space/permissions and re-run." >&2
  exit 1
fi
