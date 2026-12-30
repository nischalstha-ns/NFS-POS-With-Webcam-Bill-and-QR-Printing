# Architecture

NFS-POS is a modified version of **NodeDR POS** by Raktim Ranjit (AGPL-3.0);
see [NOTICE.md](NOTICE.md) and [LICENSE](LICENSE). Upstream credit and
licence notices stay in place.

## Shape

```
Browser / tablet / phone (LAN)
        |  http://<shop-device>:1994
Frontend (Next.js, frontend/)  -- rewrites /api -->  Backend (Express, backend/, :4000 internal)
                                                        |
                                              SQLite file in visible data/ folder
                                              (pos.db + product-images/, payment-qr/,
                                               signatures/, entity-images/, backups/)
Optional: print-bridge/ (host printers), updater/ (opt-in), Caddy (LAN HTTPS for camera)
```

- **Offline local first.** The SQLite file in `data/` *is* the shop. There is
  no cloud copy and no sync queue for sales: a sale is durable when its local
  transaction commits (WAL). Extra tills must point at the same backend on
  the LAN; two separate installs never merge. The only sync is the optional
  branch→hub periodic snapshot (last-snapshot-wins), not a per-sale queue.
- **Frontend** (`frontend/app/(app)/`): POS, inventory, codes/QR labels,
  customers/udharo, suppliers/purchasing, expenses, sales, reports,
  dashboard, day-end, settings, team, branches, warranty. Step-wise Enter
  checkout (Products → Cart → Payment → Confirm, never straight to review),
  full keyboard operation, Easy Mode, English/Nepali/Spanish.
- **Backend** (`backend/src/`): `routes/` (265 route handlers), `lib/`
  (checkout, pricing, reports, Nepal payments/billing, codes, offline
  backup/restore, system check), `middleware/` (auth, permissions, CSRF),
  Prisma over better-sqlite3 (55 models, 37 migrations).
- **Payments (Nepal only for new sales):** Cash / Card / eSewa / FonePay /
  QR / Split / Udharo. eSewa/FonePay/QR are admin-set static QR images the
  cashier confirms manually — there is no gateway API. UPI exists only as a
  legacy value on historical rows; it is never offered for a new sale.
- **Nepal PAN/VAT billing** follows the prescribed bill format only. It is
  **not IRD-approved and not CBMS-connected** — do not present it as such.
- **Duplicate prevention:** checkout carries an idempotency `checkoutKey`
  (unique in DB); invoice numbers are unique; unit QRs are unique per
  physical piece and a sold unit scan is blocked.
- **Backup/restore:** zip of `pos.db` (VACUUM INTO snapshot) + asset folders
  + manifest; restore is validated (integrity + schema) and *staged*,
  applied at next boot with current data preserved in `data/backups/` first.
- **Hardware honesty:** the server measures itself (CPU/RAM/disk, see
  `GET /api/offline/status` → `system`) and reports configured printer
  settings. Webcam/USB-scanner/mobile-scanner presence is a browser/LAN
  property the server cannot detect; a test scan/print is the verdict.

See [DATABASE.md](DATABASE.md), [API_DOCUMENTATION.md](API_DOCUMENTATION.md),
[SECURITY.md](SECURITY.md), [DEPLOYMENT.md](DEPLOYMENT.md).
