#!/usr/bin/env bash
# Stub test for scripts/migrate-data-volume.sh — no Docker daemon needed.
# A fake `docker` simulates volumes as folders under $STUB_VOLUMES and
# actually performs the copy for `docker run ... sh -c 'cp -a /from/. /to/'`.
# Branches: (1) no data + old volume -> copied, (2) data exists -> untouched,
# (3) neither -> fresh empty data, (4) re-run -> idempotent no-op,
# (5) data with other files, no pos.db -> untouched warning.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export STUB_VOLUMES="$TMP/volumes"
mkdir -p "$STUB_VOLUMES" "$TMP/bin"

cat > "$TMP/bin/docker" <<'STUB'
#!/usr/bin/env bash
# Fake docker for the migration stub test.
case "$1 $2" in
  "info "*) exit 0 ;;
  "volume ls")
    for d in "$STUB_VOLUMES"/*/; do [ -d "$d" ] && basename "$d"; done
    exit 0 ;;
  "volume inspect") [ -d "$STUB_VOLUMES/$3" ] ;;
  "image inspect") exit 1 ;;  # force alpine helper path
  "ps "*) exit 0 ;;           # nothing running
  "stop "*) exit 0 ;;
  "run "*)
    shift
    from=""; to=""; cmd=()
    while [ $# -gt 0 ]; do
      case "$1" in
        --rm) shift ;;
        -v) case "$2" in
              *:/from:ro) from="$STUB_VOLUMES/${2%%:/from:ro}" ;;
              *:/to) to="${2%%:/to}" ;;
            esac; shift 2 ;;
        alpine:latest|nfs-pos-backend:latest) shift; cmd=("$@"); break ;;
        *) shift ;;
      esac
    done
    if [ "${cmd[0]:-}" = "test" ]; then
      [ -f "$from/pos.db" ]
    elif [ "${cmd[0]:-}" = "sh" ]; then
      cp -a "$from/." "$to/"
    fi
    ;;
  *) echo "stub docker: unhandled: $*" >&2; exit 1 ;;
esac
STUB
chmod +x "$TMP/bin/docker"

pass=0
check() { # name, condition-result
  if [ "$2" = "0" ]; then echo "PASS: $1"; pass=$((pass+1));
  else echo "FAIL: $1" >&2; exit 1; fi
}
run_migrate() { # project-dir
  NFS_POS_PROJECT_DIR="$1" DOCKER_BIN="$TMP/bin/docker" \
    bash "$ROOT/scripts/migrate-data-volume.sh" >/dev/null
}

# 1. No ./data db + old volume with data -> copied (incl. subfolders/secret)
mkdir -p "$STUB_VOLUMES/nfs-pos_data/product-images" "$TMP/p1/data"
echo "SHOPDB" > "$STUB_VOLUMES/nfs-pos_data/pos.db"
echo "secret" > "$STUB_VOLUMES/nfs-pos_data/.jwt-secret"
echo "img" > "$STUB_VOLUMES/nfs-pos_data/product-images/a.png"
touch "$TMP/p1/data/.gitkeep"
run_migrate "$TMP/p1"
[ "$(cat "$TMP/p1/data/pos.db")" = "SHOPDB" ] && [ -f "$TMP/p1/data/.jwt-secret" ] \
  && [ -f "$TMP/p1/data/product-images/a.png" ]
check "old volume copied into ./data" "$?"

# 4. Re-run is an idempotent no-op (volume changed, ./data must not)
echo "NEWER" > "$STUB_VOLUMES/nfs-pos_data/pos.db"
run_migrate "$TMP/p1"
[ "$(cat "$TMP/p1/data/pos.db")" = "SHOPDB" ]
check "re-run never overwrites ./data" "$?"

# 2. Existing ./data/pos.db, no volume -> untouched
mkdir -p "$TMP/p2/data"; echo "MINE" > "$TMP/p2/data/pos.db"
rm -rf "$STUB_VOLUMES/nfs-pos_data"
run_migrate "$TMP/p2"
[ "$(cat "$TMP/p2/data/pos.db")" = "MINE" ]
check "existing ./data untouched" "$?"

# 3. Neither -> fresh empty ./data created
run_migrate "$TMP/p3"
[ -d "$TMP/p3/data" ] && [ ! -f "$TMP/p3/data/pos.db" ]
check "fresh install creates empty ./data" "$?"

# 5. ./data has other files but no pos.db + volume exists -> untouched
mkdir -p "$STUB_VOLUMES/nodedr-pos_data" "$TMP/p5/data"
echo "SHOPDB" > "$STUB_VOLUMES/nodedr-pos_data/pos.db"
echo "partial" > "$TMP/p5/data/restore-note.txt"
run_migrate "$TMP/p5"
[ ! -f "$TMP/p5/data/pos.db" ] && [ -f "$TMP/p5/data/restore-note.txt" ]
check "non-empty ./data without pos.db left untouched" "$?"

echo "All $pass migration stub tests passed."
