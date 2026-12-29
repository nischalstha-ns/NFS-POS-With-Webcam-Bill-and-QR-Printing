#!/usr/bin/env bash
# NFS-POS zero-setup launcher for Linux / macOS.
# Double-click equivalent: ./start.sh
# It installs Docker automatically if missing, creates .env with a random
# updater token on first run, starts the stack (low-end profile on
# <=3 GB RAM), waits for the panel, and opens the browser.
# Safe to re-run any time. Windows: double-click NFS-POS.bat instead.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

OS="$(uname -s)"
echo "============================================"
echo "  NFS-POS - starting your shop panel ($OS)"
echo "============================================"

# --- helpers ---------------------------------------------------------------
SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  fi
fi
DOCKER=(docker)

docker_daemon_ok() { "${DOCKER[@]}" info >/dev/null 2>&1; }
compose_ok() { "${DOCKER[@]}" compose version >/dev/null 2>&1; }

fail() {
  echo "[X] $1" >&2
  [ -n "${2:-}" ] && echo "    $2" >&2
  exit 1
}

start_docker_service() {
  if [ "$OS" = "Darwin" ]; then
    echo "Starting Docker Desktop..."
    open -a Docker >/dev/null 2>&1 || true
  elif command -v systemctl >/dev/null 2>&1; then
    echo "Starting the Docker service..."
    $SUDO systemctl enable --now docker >/dev/null 2>&1 || $SUDO systemctl start docker >/dev/null 2>&1 || true
  elif command -v service >/dev/null 2>&1; then
    echo "Starting the Docker service..."
    $SUDO service docker start >/dev/null 2>&1 || true
  fi
}

wait_for_docker() {
  for _ in $(seq 1 40); do
    docker_daemon_ok && return 0
    sleep 3
  done
  return 1
}

install_docker_linux() {
  echo "Docker is not installed. Installing it automatically (one time)..."
  echo "You may be asked for your computer password - that is normal."
  if [ -z "$SUDO" ] && [ "$(id -u)" -ne 0 ]; then
    fail "Docker needs administrator rights to install, and 'sudo' was not found." \
         "Log in as an administrator, or install Docker manually: https://docs.docker.com/engine/install/ then run ./start.sh again."
  fi

  installed=""
  # Preferred: Docker's official convenience script.
  if command -v curl >/dev/null 2>&1; then
    tmp_installer="$(mktemp)"
    if curl -fsSL https://get.docker.com -o "$tmp_installer" && [ -s "$tmp_installer" ]; then
      if $SUDO sh "$tmp_installer"; then
        installed=1
      else
        echo "[!] Docker's install script did not finish. Trying your system package manager..."
      fi
    else
      echo "[!] Could not download Docker's install script. Trying your system package manager..."
    fi
    rm -f "$tmp_installer"
  fi

  # Fallback: distro packages.
  if [ -z "$installed" ]; then
    if command -v apt-get >/dev/null 2>&1; then
      $SUDO apt-get update -y || true
      $SUDO apt-get install -y docker.io docker-compose-v2 \
        || $SUDO apt-get install -y docker.io docker-compose-plugin \
        || fail "Automatic Docker install failed." "Install Docker manually: https://docs.docker.com/engine/install/ then run ./start.sh again."
    elif command -v dnf >/dev/null 2>&1; then
      $SUDO dnf install -y docker docker-compose-plugin \
        || $SUDO dnf install -y moby-engine docker-compose \
        || fail "Automatic Docker install failed." "Install Docker manually: https://docs.docker.com/engine/install/ then run ./start.sh again."
    elif command -v pacman >/dev/null 2>&1; then
      $SUDO pacman -Sy --noconfirm docker docker-compose \
        || fail "Automatic Docker install failed." "Install Docker manually: https://docs.docker.com/engine/install/ then run ./start.sh again."
    else
      fail "Could not install Docker automatically on this system." \
           "Install Docker manually: https://docs.docker.com/engine/install/ then run ./start.sh again."
    fi
  fi

  command -v docker >/dev/null 2>&1 || fail "Docker install finished but the 'docker' command was not found." \
    "Restart the computer, then run ./start.sh again."
  echo "[OK] Docker installed."
}

install_docker_mac() {
  echo "Docker is not installed. Installing Docker Desktop automatically (one time)..."
  if command -v brew >/dev/null 2>&1; then
    brew install --cask docker || fail "Automatic Docker Desktop install failed." \
      "Install it manually: https://www.docker.com/products/docker-desktop/ then run ./start.sh again."
    echo "[OK] Docker Desktop installed."
  else
    fail "Docker Desktop is not installed and Homebrew was not found for auto-install." \
         "Install Docker Desktop: https://www.docker.com/products/docker-desktop/ then run ./start.sh again."
  fi
}

# --- 1. Docker present, compose present, daemon running --------------------
if ! command -v docker >/dev/null 2>&1; then
  if [ "$OS" = "Darwin" ]; then install_docker_mac; else install_docker_linux; fi
elif ! compose_ok; then
  echo "Docker is installed but the Compose plugin is missing. Fixing automatically..."
  if [ "$OS" = "Darwin" ]; then install_docker_mac; else install_docker_linux; fi
  compose_ok || fail "The 'docker compose' plugin is still missing after install." \
    "Update Docker to a current version, then run ./start.sh again."
fi

if ! docker_daemon_ok; then
  # Maybe the daemon is fine but this user lacks socket permission.
  if [ "$OS" != "Darwin" ] && [ -n "$SUDO" ] && sudo docker info >/dev/null 2>&1; then
    echo "[OK] Docker is running (using sudo for Docker commands)."
    echo "     Tip: log out and back in once so Docker works without sudo."
    DOCKER=(sudo docker)
    # Add user to docker group for next time (best effort).
    $SUDO usermod -aG docker "$(id -un)" >/dev/null 2>&1 || true
  else
    start_docker_service
    if ! wait_for_docker; then
      # Last try via sudo before giving up.
      if [ "$OS" != "Darwin" ] && [ -n "$SUDO" ] && sudo docker info >/dev/null 2>&1; then
        DOCKER=(sudo docker)
        $SUDO usermod -aG docker "$(id -un)" >/dev/null 2>&1 || true
      else
        fail "Docker is installed but did not start." \
             "Start Docker manually (on Linux: sudo systemctl start docker), wait a minute, then run ./start.sh again."
      fi
    fi
  fi
fi
echo "[OK] Docker is running."

# --- 2. Zero-setup .env (first run only, never overwritten) -----------------
if [ ! -f .env ]; then
  echo "First run: creating settings file (.env) with a random security token..."
  if command -v openssl >/dev/null 2>&1; then
    TOKEN="$(openssl rand -hex 32)"
  else
    TOKEN="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
  fi
  umask 077
  cat > .env <<EOF
# Created automatically by start.sh on first run. Keep this file private.
# Unique per-install secret for in-app updates. Do not share it.
UPDATER_TOKEN=${TOKEN}
UPDATE_CHECK_ENABLED=false
HOST_PORT=1994
NFS_POS_UID=$(id -u)
NFS_POS_GID=$(id -g)
EOF
  chmod 600 .env 2>/dev/null || true
  unset TOKEN
  echo "[OK] Settings created. No manual setup needed."
else
  if ! grep -qE '^UPDATER_TOKEN=.+' .env; then
    echo "[!] Your .env has no UPDATER_TOKEN, so in-app updates stay disabled."
    echo "    Everything else works. To enable updates, add a random token to .env"
    echo "    (see .env.example), or delete .env and re-run ./start.sh."
  fi
fi

# Host ids so files in the visible ./data folder stay owned by you, not
# root (backend entrypoint chowns + drops privileges). Added once.
if ! grep -qE '^NFS_POS_UID=' .env; then
  printf 'NFS_POS_UID=%s\nNFS_POS_GID=%s\n' "$(id -u)" "$(id -g)" >> .env
fi

# --- 2b. Visible data folder: migrate old Docker volume into ./data -------
# One-time, idempotent, never overwrites an existing ./data/pos.db.
DOCKER_BIN="${DOCKER[*]}" bash scripts/migrate-data-volume.sh

# --- 3. Low-end detection: <=3 GB RAM uses the low-end profile -------------
COMPOSE_FILES=(-f docker-compose.yml)
RAM_GB="${NFS_POS_RAM_GB:-}"
if [ -z "$RAM_GB" ]; then
  if [ "$OS" = "Linux" ] && [ -r /proc/meminfo ]; then
    RAM_KB="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo)"
    RAM_GB=$((RAM_KB / 1024 / 1024))
  elif [ "$OS" = "Darwin" ]; then
    RAM_GB=$(( $(sysctl -n hw.memsize) / 1024 / 1024 / 1024 ))
  fi
fi
if [ -n "$RAM_GB" ] && [ "$RAM_GB" -le 3 ]; then
  echo "[OK] Low-memory machine detected (${RAM_GB} GB RAM) - using low-end profile."
  COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.lowend.yml)
fi

# --- 4. Port (default 1994, overridable in .env) ----------------------------
PORT=1994
env_port="$(grep -E '^HOST_PORT=' .env | tail -1 | cut -d= -f2 | tr -d '[:space:]' || true)"
[ -n "$env_port" ] && PORT="$env_port"

# --- 4b. Offline face-recognition models (one-time download, optional) ----
# Tiny local models for POS customer recognition. Non-fatal: without them
# everything else works, the Recognize button just shows setup help.
if [ ! -f frontend/public/models/face-api.min.js ]; then
  echo "Downloading offline face-recognition models (one time, ~7 MB)..."
  bash scripts/download-face-models.sh || echo "[!] Face models not downloaded (offline?) - recognition disabled until scripts/download-face-models.sh succeeds."
fi

# --- 5. Start the stack (builds images on first run) ------------------------
echo "Starting NFS-POS... (first run downloads/builds and can take a few minutes)"
if ! "${DOCKER[@]}" compose "${COMPOSE_FILES[@]}" up -d --build; then
  fail "NFS-POS failed to start. The error is shown above." \
       "Common fixes: free disk space, check nothing else uses port ${PORT}, then run ./start.sh again."
fi

# --- 6. Wait for the panel, then open the browser ---------------------------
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
echo "     First time? The panel will ask you to create your admin account."
echo "     Other phones/tablets on the same Wi-Fi can open this machine's"
echo "     IP address with port ${PORT} (for example http://192.168.1.10:${PORT})."

if [ "${NFS_POS_SKIP_BROWSER:-}" != "1" ]; then
  if [ "$OS" = "Darwin" ]; then
    open "http://localhost:${PORT}" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:${PORT}" >/dev/null 2>&1 || true
  fi
fi
