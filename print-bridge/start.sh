#!/bin/sh
# NFS-POS print bridge launcher (Linux / macOS).
# Requires Node.js >= 20. No npm install needed: zero dependencies.
set -eu
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node.js 20 or newer from https://nodejs.org" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Node.js >= 20 is required (found $(node --version))." >&2
  exit 1
fi

# server.js prints the bridge URL and token at startup.
exec node server.js
