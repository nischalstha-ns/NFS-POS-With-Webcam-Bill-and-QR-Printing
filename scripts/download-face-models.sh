#!/usr/bin/env bash
# Offline face recognition assets (audit 63): face-api.js + tiny models,
# downloaded ONCE at install/setup (needs internet that one time), then
# served locally from frontend/public/models — recognition itself is fully
# offline, no cloud, no CDN at runtime. Binaries are not committed to git
# (7.2 MB); every file is sha256-pinned below.
set -euo pipefail
cd "$(dirname "$0")/.."
DIR="frontend/public/models"
mkdir -p "$DIR"
BASE="https://raw.githubusercontent.com/justadudewhohacks/face-api.js/master"

declare -A FILES=(
  [face-api.min.js]="dist/face-api.min.js 5d66ec95338d7fcc365ce15481b8599baf4b6e22c9a624b76d4ca821a669a659"
  [tiny_face_detector_model-weights_manifest.json]="weights/tiny_face_detector_model-weights_manifest.json 14c60659a31b6b7b1320077171b8f8adcb24ef0e62dde62ce603bcb49a1b49b5"
  [tiny_face_detector_model-shard1]="weights/tiny_face_detector_model-shard1 b7503ce7df31039b1c43316a9b865cab6a70dd748cc602d3fa28b551503c3871"
  [face_landmark_68_tiny_model-weights_manifest.json]="weights/face_landmark_68_tiny_model-weights_manifest.json 3c63b8984302c187b218d9ef5aa149ed8c2c7fa3fe54db078614692bc48d153c"
  [face_landmark_68_tiny_model-shard1]="weights/face_landmark_68_tiny_model-shard1 b98e9f2f7da76f8a6dda9741a36ed485b224b889d552de2b2c1bb16217f67bfc"
  [face_recognition_model-weights_manifest.json]="weights/face_recognition_model-weights_manifest.json 6619f4126f845c1f7857f39cbd79565f375734f46e0dd25d9602f8dc21cda9f5"
  [face_recognition_model-shard1]="weights/face_recognition_model-shard1 412566a2b8d814d84c60b8055ec5d3b3b2328ef7cd7853384e03ec3db7b053d8"
  [face_recognition_model-shard2]="weights/face_recognition_model-shard2 69350fdecd845c532e44dd8f7d0521c773505ef46b87cc34f46640a0cc334ecc"
)

check() { # file sha256
  [ -f "$DIR/$1" ] && echo "$2  $DIR/$1" | sha256sum -c - >/dev/null 2>&1
}

for name in "${!FILES[@]}"; do
  read -r path sha <<<"${FILES[$name]}"
  if check "$name" "$sha"; then
    echo "ok (cached) $name"
    continue
  fi
  echo "downloading $name"
  curl -fsSL -o "$DIR/$name.tmp" "$BASE/$path"
  mv "$DIR/$name.tmp" "$DIR/$name"
  if ! check "$name" "$sha"; then
    echo "ERROR: sha256 mismatch for $name — deleting" >&2
    rm -f "$DIR/$name"
    exit 1
  fi
done
echo "Face models ready in $DIR (offline from now on)."
echo "Rebuild/restart the frontend so Docker picks them up: docker compose up -d --build"
