# Deployment

## Where it runs
Real billing runs **locally in the shop** (`http://<device>:1994`, Docker
Compose: frontend + backend + optional updater/Caddy). A hosted copy (e.g.
Vercel) is a frontend/PWA shell only — the backend and the SQLite data stay
on the shop device; do not treat a hosted shell as the billing system.

## Compose services
- `frontend` — published on `${HOST_PORT:-1994}` → container 3000.
- `backend` — internal `:4000` only (not published; add `ports:` temporarily
  only for debugging, then remove).
- `updater` — opt-in update checks; per-install token.
- `caddy` (profile) — LAN HTTPS so phone/tablet cameras can scan (browsers
  block camera on plain-http LAN addresses). See README camera section.
- Low-end overlay `docker-compose.lowend.yml` caps heap/container memory
  for 2 GB tills.

## Data & backup
Everything lives in the visible `data/` folder (`pos.db`, images, payment
QRs, signatures, `backups/`). Backup: Settings → Offline & backup →
Download backup (admin + password), or copy `data/` while stopped.
Restore is validated and staged, applied at next restart, with the current
data preserved in `data/backups/pre-import-*.zip` first. Keep at least one
backup copy off the shop device.

## Before going live on a device
1. Backup taken and restore validated once.
2. Real printer: receipt + label test prints; cash drawer if used.
3. Real scanner/camera/mobile-scanner test scans.
4. PAN saved in Settings → Nepal Billing if bills must show it (a missing
   PAN on the receipt usually means it was never saved).
5. Admin/manager/cashier accounts with least-privilege permissions.
