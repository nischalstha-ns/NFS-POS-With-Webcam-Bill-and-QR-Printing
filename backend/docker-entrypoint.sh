#!/bin/sh
# Backend entrypoint: make the bind-mounted ./data folder host-owned.
#
# The shop data folder is bind-mounted from the project folder
# (./data:/app/data) so the owner can see/back it up. On Linux, files a
# root container creates there would be root-owned on the host — visible
# but not deletable/restorable without sudo. So when the launcher passes
# the host user's ids (NFS_POS_UID / NFS_POS_GID, written to .env by
# start.sh), chown the data folder to them and drop privileges before
# starting. Unset/0 (Windows Docker Desktop, CasaOS, deb, manual runs)
# keeps the historical root behaviour exactly.
set -e

mkdir -p /app/data

uid="${NFS_POS_UID:-0}"
gid="${NFS_POS_GID:-0}"
case "$uid" in ''|*[!0-9]*) uid=0 ;; esac
case "$gid" in ''|*[!0-9]*) gid=0 ;; esac

if [ "$(id -u)" = "0" ] && [ "$uid" != "0" ]; then
  # Best effort: Docker Desktop (macOS/Windows) bind mounts may reject
  # chown; ownership there is already mapped to the host user.
  chown -R "$uid:$gid" /app/data 2>/dev/null || true
  export HOME=/tmp
  exec su-exec "$uid:$gid" "$@"
fi

exec "$@"
