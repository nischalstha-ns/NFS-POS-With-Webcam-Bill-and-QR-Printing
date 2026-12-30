# Database

- **Engine:** SQLite (better-sqlite3 via Prisma), WAL mode. One file:
  `data/pos.db` in the visible project `data/` folder (`DATABASE_URL`
  overrides, e.g. in Docker/tests). Asset folders beside it:
  `product-images/`, `entity-images/`, `payment-qr/`, `signatures/`,
  `backups/`. Copying `data/` copies the whole shop; deleting the project
  deletes the data.
- **Schema:** `backend/prisma/schema.prisma` — 55 models, 37 migrations in
  `backend/prisma/migrations/`, applied with `prisma migrate deploy` on
  boot/install. Never edit an applied migration; add a new one.
- **Key invariants:** `Invoice.invoiceNumber` unique; `Invoice.checkoutKey`
  unique (duplicate-checkout prevention); permanent sequential NFS product
  codes; unique QR per physical unit with lifecycle status; stock movements
  recorded for adjustments/sales/returns; cancelled invoices excluded from
  reports; Nepal billing snapshot stored on the invoice at issue time.
- **Integrity:** `PRAGMA quick_check` surfaced in `GET /api/offline/status`;
  backups are VACUUM INTO snapshots zipped with a manifest and validated
  (integrity + schema + migration age) before a staged restore; restore
  applies at next boot, preserving current data in `data/backups/` first.
- **Migration caution:** moving the data location is not done on stub
  tests — verify products are visible in Inventory on the real device
  before deleting any old volume/folder.
