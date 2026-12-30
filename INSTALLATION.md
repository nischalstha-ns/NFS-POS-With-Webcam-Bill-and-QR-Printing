# Installation

Full detail (launchers, camera-over-HTTPS, hardware) is in
[README.md](README.md#install). Short version:

## Requirements
- 2 GB RAM minimum (low-end profile), 4 GB comfortable; dual-core 64-bit;
  2 GB free disk plus photos/backups. Windows 10/11, Linux or macOS.
- Docker with Compose for the normal install; Node ≥ 20.9 only for
  development without Docker ([DEVELOPMENT.md](DEVELOPMENT.md)).

## Docker (recommended)
```sh
docker compose up -d --build
# open http://<shop-device>:1994 and complete first-run setup
```
Low-end (2 GB) till:
```sh
docker compose -f docker-compose.yml -f docker-compose.lowend.yml up -d
```
One-click launchers: `NFS-POS.bat` (Windows), `./start.sh` / `./install.sh`
(Linux/macOS). Shop data lands in the visible project `data/` folder —
backing up is copying that folder (or Settings → Offline & backup →
Download backup). **Deleting the project folder deletes the data.**

## First run
1. Create the admin account with the one-time setup token shown by the
   installer/logs.
2. Settings: shop name/address, Nepal billing PAN (9 digits) if used,
   payment QR images (eSewa/FonePay/QR), printer method/width.
3. Add products (single, bulk grid, or CSV import), print QR/barcode labels.
4. Test one sale, one label print and one receipt print on the real
   hardware before relying on it — software tests cannot prove your printer.

## Updating
`git pull` then rebuild (`docker compose up -d --build`); migrations run on
boot. Take a backup first. See [DEPLOYMENT.md](DEPLOYMENT.md).
