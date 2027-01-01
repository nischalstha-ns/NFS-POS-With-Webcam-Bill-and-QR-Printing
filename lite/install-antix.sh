#!/bin/sh
# NFS POS Lite installer for antiX 26 32-bit (386-full), 2GB RAM PC.
# No Docker, no Node: Python 3 standard library only.
# Usage (from the lite/ folder):  sh install-antix.sh [path-to-old-pos.db]
set -eu
SRC_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DEST="$HOME/nfs-lite"
DATA="$HOME/nfs-lite-data"

echo "== NFS POS Lite install (antiX 32-bit) =="
if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 chhaina, install gardai (sudo password lagna sakchha)..."
  sudo apt-get update && sudo apt-get install -y python3
fi
python3 -c 'import sqlite3,http.server; print("python3 + sqlite OK")'

mkdir -p "$DEST" "$DATA"
cp "$SRC_DIR/nfs_lite.py" "$DEST/"
cp "$SRC_DIR/README.md" "$DEST/" 2>/dev/null || true

cat > "$DEST/start-nfs-lite.sh" <<EOF
#!/bin/sh
# NFS POS Lite start: browser ma http://127.0.0.1:1995 kholchha
cd "$DEST"
python3 nfs_lite.py --host 127.0.0.1 --port 1995 --db "$DATA/nfs-lite.db" &
PID=\$!
sleep 2
(xdg-open http://127.0.0.1:1995 >/dev/null 2>&1 || firefox-esr http://127.0.0.1:1995 >/dev/null 2>&1 || true) &
echo "NFS POS Lite chalyo: http://127.0.0.1:1995 (band garna yo window ma Ctrl+C)"
wait \$PID
EOF
chmod +x "$DEST/start-nfs-lite.sh"

# Desktop shortcut (IceWM/Fluxbox desktop + menu friendly)
mkdir -p "$HOME/Desktop" "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/nfs-lite.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=NFS POS Lite
Comment=Shop billing (32-bit Lite)
Exec=sh $DEST/start-nfs-lite.sh
Terminal=true
Categories=Office;
EOF
cp "$HOME/.local/share/applications/nfs-lite.desktop" "$HOME/Desktop/" 2>/dev/null || true
chmod +x "$HOME/Desktop/nfs-lite.desktop" 2>/dev/null || true

# Optional: import products/customers/settings from full NFS POS pos.db
if [ "${1:-}" != "" ]; then
  echo "Purano pos.db bata import gardai: $1"
  python3 "$DEST/nfs_lite.py" --db "$DATA/nfs-lite.db" --import-posdb "$1" --import-only
fi

echo ""
echo "Done. Desktop ko 'NFS POS Lite' icon click gara, wa:"
echo "  sh $DEST/start-nfs-lite.sh"
echo "Browser: http://127.0.0.1:1995  (first time admin password set gara)"
echo "Data: $DATA/nfs-lite.db  (backup = yo file pendrive ma copy)"
echo "Settings ma 9-digit PAN save gara. PAN format matra ho, IRD-approved hoina."
