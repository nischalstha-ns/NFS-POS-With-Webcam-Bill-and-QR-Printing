#!/usr/bin/env bash
# Install Docker Engine on Linux (Ubuntu/Debian), then run nodedr-pos install.sh.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "==> Detecting OS..."
if [ -f /etc/os-release ]; then
  . /etc/os-release
  OS_ID="${ID}"
  OS_VERSION_ID="${VERSION_ID}"
else
  echo "Error: cannot detect OS (/etc/os-release missing)." >&2
  exit 1
fi

echo "==> Installing Docker Engine..."
case "${OS_ID}" in
  ubuntu|debian)
    sudo apt-get update -y
    sudo apt-get install -y ca-certificates curl gnupg lsb-release

    sudo install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/${OS_ID}/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
    sudo chmod a+r /etc/apt/keyrings/docker.gpg

    echo \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/${OS_ID} \
      $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
      | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

    sudo apt-get update -y
    # Remove the Ubuntu-provided docker-compose-v2 which conflicts with
    # Docker's official docker-compose-plugin (same cli-plugins file).
    sudo apt-get remove -y docker-compose-v2 docker-compose 2>/dev/null || true
    sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    ;;
  *)
    echo "Unsupported OS: ${OS_ID}. Install Docker manually from https://docs.docker.com/engine/install/ and re-run." >&2
    exit 1
    ;;
esac

echo "==> Starting and enabling Docker..."
sudo systemctl enable --now docker

echo "==> Adding user '$USER' to the 'docker' group..."
sudo usermod -aG docker "$USER" || true

echo "==> Verifying Docker..."
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  echo "Docker and Docker Compose are installed."
else
  echo "Docker installed but not yet usable in this session." >&2
  echo "Log out and back in (or run: newgrp docker), then re-run ./install.sh" >&2
  exit 0
fi

echo "==> Running nodedr-pos install.sh..."
./install.sh
