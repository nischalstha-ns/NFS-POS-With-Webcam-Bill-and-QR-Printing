#!/usr/bin/env bash
# NFS-POS daily launcher for Linux / macOS.
# Detects the OS and machine memory, starts the Docker stack (low-end
# profile on <=3 GB RAM), waits for the panel, and opens the browser.
# Windows: double-click NFS-POS.bat instead.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

OS="$(uname -s)"
echo "============================================"
echo "  NFS-POS - starting your shop panel ($OS)"
echo "============================================"

# --- 1. Docker installed and running? --------------------------------------
if ! command -v docker >/dev/null 2>&1; then
  echo "[X] Docker is not installed on this computer." >&2
  if [ "$OS" = "Darwin" ]; then
    echo "    Install Docker Desktop: https://www.docker.com/products/docker-desktop/" >&2
  else
    echo "    Install Docker Engine: https://docs.docker.com/engine/install/" >&2
    echo "    (or run scripts/install-docker.sh from this repo)" >&2
  fi
  echo "    Then run ./start.sh again." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "[X] The 'docker compose' plugin was not found. Update Docker to a version bundling Compose v2." >&2
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  if [ "$OS" = "Darwin" ]; then
    echo "Docker is not running. Starting Docker Desktop..."
    open -a Docker || true
    for _ in $(seq 1 40); do
      docker info >/dev/null 2>&1 && break
      sleep 3
    done
  fi
  if ! docker info >/dev/null 2>&1; then
    echo "[X] Docker is installed but not running (or your user can't talk to it)." >&2
    echo "    Start Docker; on Linux add your user to the 'docker' group or re-run with sudo." >&2
    exit 1
  fi
fi
echo "[OK] Docker is running."

# --- 2. Low-end detection: <=3 GB RAM uses the low-end profile -------------
COMPOSE_FILES=(-f docker-compose.yml)
RAM_GB=""
if [ "$OS" = "Linux" ] && [ -r /proc/meminfo ]; then
  RAM_KB="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
  RAM_GB=$((RAM_KB / 1024 / 1024))
elif [ "$OS" = "Darwin" ]; then
  RAM_GB=$(( $(sysctl -n hw.memsize) / 1024 / 1024 / 1024 ))
fi
if [ -n "$RAM_GB" ] && [ "$RAM_GB" -le 3 ]; then
  echo "[OK] Low-memory machine detected (${RAM_GB} GB RAM) - using low-end profile."
  COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.lowend.yml)
fi

# --- 3. Port (default 1994, overridable in .env) ----------------------------
PORT=1994
if [ -f .env ]; then
  env_port="$(grep -E '^HOST_PORT=' .env | tail -1 | cut -d= -f2 | tr -d '[:space:]' || true)"
  [ -n "$env_port" ] && PORT="$env_port"
fi

# --- 4. Start the stack (builds images on first run) ------------------------
echo "Starting NFS-POS... (first run builds images and can take a few minutes)"
docker compose "${COMPOSE_FILES[@]}" up -d --build

# --- 5. Wait for the panel, then open the browser ---------------------------
echo "Waiting for the panel at http://localhost:${PORT} ..."
ready=""
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null --max-time 2 "http://localhost:${PORT}/login" 2>/dev/null; then
    ready=1
    break
  fi
  sleep 2
done
if [ -z "$ready" ]; then
  echo "[!] Panel is taking long. It may still be starting." >&2
  echo "    Try http://localhost:${PORT} in a minute. Logs: docker compose ${COMPOSE_FILES[*]} logs -f" >&2
  exit 1
fi

echo "[OK] NFS-POS is running: http://localhost:${PORT}"
echo "     Other phones/tablets on the same Wi-Fi can open this machine's"
echo "     IP address with port ${PORT} (for example http://192.168.1.10:${PORT})."

if [ "$OS" = "Darwin" ]; then
  open "http://localhost:${PORT}" || true
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "http://localhost:${PORT}" >/dev/null 2>&1 || true
fi
