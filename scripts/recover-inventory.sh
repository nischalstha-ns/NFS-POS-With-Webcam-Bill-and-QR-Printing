#!/usr/bin/env bash
# NFS-POS Inventory recovery: old Docker volume -> visible ./data folder.
#
# Why: the normal migration (scripts/migrate-data-volume.sh) does nothing
# once ./data/pos.db exists. If the app was started once before migration,
# ./data holds a new EMPTY database and the real products stay in the old
# Docker volume, so Inventory looks empty.
#
# This script is safe by design:
#   * It first COUNTS products in ./data and in every candidate old volume.
#   * It only copies when ./data has 0 products and a volume has more.
#   * If ./data already has products, it changes nothing and tells you.
#   * Before copying it backs up the current ./data folder (timestamped).
#   * It never deletes the old Docker volume.
#
# Usage:
#   bash recover-inventory.sh [path]           # dry-run counts only (default)
#   bash recover-inventory.sh --apply [path]   # backup + copy + verify
set -euo pipefail

CHECK_ONLY=1  # dry-run by default; pass --apply to copy
PROJECT_DIR=""
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=1 ;;
    --apply) CHECK_ONLY=0 ;;
    *) PROJECT_DIR="$arg" ;;
  esac
done

if [ -z "$PROJECT_DIR" ]; then
  if [ -f "./docker-compose.yml" ]; then
    PROJECT_DIR="$(pwd)"
  elif [ -f "$HOME/Github/NFS-POS-With-Webcam-Bill-and-QR-Printing/nfs-pos/docker-compose.yml" ]; then
    PROJECT_DIR="$HOME/Github/NFS-POS-With-Webcam-Bill-and-QR-Printing/nfs-pos"
  else
    echo "[X] Could not find the nfs-pos folder. Run it like:"
    echo "    bash recover-inventory.sh ~/Github/NFS-POS-With-Webcam-Bill-and-QR-Printing/nfs-pos"
    exit 1
  fi
fi
PROJECT_DIR="$(cd "$PROJECT_DIR" && pwd)"
DATA_DIR="$PROJECT_DIR/data"
DOCKER_BIN="${DOCKER_BIN:-docker}"
# shellcheck disable=SC2206
DOCKER=($DOCKER_BIN)

say() { echo "[recover] $1"; }
say "Project folder: $PROJECT_DIR"

if ! "${DOCKER[@]}" info >/dev/null 2>&1; then
  echo "[X] Docker is not running/reachable. Start Docker, then re-run."
  exit 1
fi

# Count rows in the Product table of a pos.db file. Prints -1 if unreadable.
count_products() {
  local db="$1"
  [ -f "$db" ] || { echo -1; return; }
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$db" <<'PY' 2>/dev/null || echo -1
import sqlite3, sys
try:
    con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
    print(con.execute('SELECT COUNT(*) FROM "Product"').fetchone()[0])
except Exception:
    print(-1)
PY
  elif command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "file:$db?mode=ro" 'SELECT COUNT(*) FROM "Product";' 2>/dev/null || echo -1
  else
    echo -1
  fi
}

HELPER_IMAGE="alpine:latest"
if "${DOCKER[@]}" image inspect nfs-pos-backend:latest >/dev/null 2>&1; then
  HELPER_IMAGE="nfs-pos-backend:latest"
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# --- Current ./data -------------------------------------------------------
data_count=-1
if [ -f "$DATA_DIR/pos.db" ]; then
  data_count="$(count_products "$DATA_DIR/pos.db")"
  say "Current data/pos.db: $(du -h "$DATA_DIR/pos.db" | cut -f1), products: $data_count"
else
  say "Current data/pos.db: not found"
fi

# --- Candidate old volumes ------------------------------------------------
project_name="$(basename "$PROJECT_DIR" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9_-]/-/g')"
candidates="${project_name}_data nfs-pos_data nodedr-pos_data"
labelled="$("${DOCKER[@]}" volume ls -q --filter label=com.docker.compose.volume=data 2>/dev/null || true)"
for v in $labelled; do
  case " $candidates " in *" $v "*) ;; *) candidates="$candidates $v" ;; esac
done

best_vol=""; best_count=0
for vol in $candidates; do
  "${DOCKER[@]}" volume inspect "$vol" >/dev/null 2>&1 || continue
  snap="$TMP/$vol"; mkdir -p "$snap"
  if "${DOCKER[@]}" run --rm -v "$vol:/from:ro" -v "$snap:/to" "$HELPER_IMAGE" \
       sh -c 'cp -a /from/. /to/ 2>/dev/null || true' >/dev/null 2>&1; then
    c="$(count_products "$snap/pos.db")"
    if [ -f "$snap/pos.db" ]; then
      say "Old volume '$vol': $(du -h "$snap/pos.db" | cut -f1), products: $c"
    else
      say "Old volume '$vol': no pos.db inside"
    fi
    if [ "$c" -gt "$best_count" ] 2>/dev/null; then best_count="$c"; best_vol="$vol"; fi
  fi
done

# --- Decide ---------------------------------------------------------------
if [ "$data_count" -gt 0 ] 2>/dev/null; then
  say "[OK] data/ already has $data_count products - nothing to recover, nothing changed."
  say "     If Inventory still looks empty, restart:  cd \"$PROJECT_DIR\" && bash start.sh"
  exit 0
fi
if [ -z "$best_vol" ]; then
  echo "[X] No old Docker volume with products was found, and data/ has none."
  echo "    Do NOT delete any Docker volume. Send Punu this output plus:"
  echo "      docker volume ls"
  exit 1
fi

say "Found your products: $best_count in volume '$best_vol', $data_count in data/."
if [ "$CHECK_ONLY" = "1" ]; then
  say "Check only - nothing changed. Re-run without --check to recover."
  exit 0
fi

# --- Recover --------------------------------------------------------------
say "Stopping NFS-POS for a safe copy (your volume is NOT deleted)..."
(cd "$PROJECT_DIR" && "${DOCKER[@]}" compose down >/dev/null 2>&1) || true

if [ -d "$DATA_DIR" ] && [ -n "$(ls -A "$DATA_DIR" 2>/dev/null | grep -vx '.gitkeep' || true)" ]; then
  backup="$PROJECT_DIR/data-backup-$(date +%Y%m%d-%H%M%S)"
  mv "$DATA_DIR" "$backup"
  say "Backed up the empty data folder to: $backup"
fi
mkdir -p "$DATA_DIR"

uid="$(id -u)"; gid="$(id -g)"
"${DOCKER[@]}" run --rm -v "$best_vol:/from:ro" -v "$DATA_DIR:/to" "$HELPER_IMAGE" \
  sh -c "{ cp -a /from/. /to/ 2>/dev/null || cp -r /from/. /to/; } && { chown -R ${uid}:${gid} /to 2>/dev/null || true; }"

new_count="$(count_products "$DATA_DIR/pos.db")"
if [ "$new_count" = "$best_count" ]; then
  say "[OK] Recovered: data/pos.db now has $new_count products."
  say "     Old volume '$best_vol' is kept untouched as a backup - do not delete it yet."
  say "     Start the shop:  cd \"$PROJECT_DIR\" && bash start.sh"
  say "     Then open Inventory and confirm your products are back."
else
  echo "[X] Copy finished but product count is $new_count (expected $best_count)."
  echo "    Your products are still safe in volume '$best_vol'. Send Punu this output."
  exit 1
fi
