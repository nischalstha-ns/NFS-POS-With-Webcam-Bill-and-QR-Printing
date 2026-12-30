# API documentation

Base: `/api` on the frontend origin (rewritten to the backend). JSON;
session cookie auth unless noted. Full route reference: [docs/API.md](docs/API.md).
265 route handlers across `backend/src/routes/`; every route enforces
auth + permission server-side.

## Main groups
| Group | Examples |
|---|---|
| Auth | `POST /auth/register` (setup token), `POST /auth/login`, `POST /auth/logout` |
| Products/inventory | `GET/POST /products`, bulk/CSV import, stock adjust, variants |
| Checkout/invoices | `POST /invoices` (idempotent `checkoutKey`, unique invoice number), returns/exchange |
| Customers/udharo | `/customers`, due payments, credit limits |
| Suppliers/purchasing | `/suppliers` (masters), `/purchasing` orders + receive, payables |
| Codes/labels/print | `/codes`, unit QRs, `/print` queue + test print |
| Reports | `/reports/overview`, `/compare?period=day\|week\|month`, `/by-cashier`, `/by-product`, `/payment-reconciliation`, `/inventory-valuation`, `/dead-stock`, CSV exports |
| **Admin dashboard** | `GET /reports/admin-dashboard` — daily/weekly/monthly revenue + profit, inventory value, low stock, best sellers (30 d), staff transactions (30 d), recent transactions; one call, reports permission |
| Offline/backup | `GET /offline/status` (incl. `system` hardware/low-resource check), `POST /offline/backup`, `POST /offline/restore/validate`, `POST /offline/restore` (staged), `DELETE /offline/restore/staged` — backup/restore are admin + password |
| Settings | `/settings`, payment QR upload, backend-connection test, unlock |
| Mobile scanner | pairing + scan relay over LAN |
| External | API-key stock/order API for e-commerce sync (see README) |

## Conventions
- Errors: `{ error: string, code?: string }` with a proper HTTP status.
- New-sale payment methods: `CASH | CARD | ESEWA | FONEPAY | QR | SPLIT |
  UDHARO`. `UPI` is rejected for new sales (legacy rows stay readable).
- Retrying `POST /invoices` with the same `checkoutKey` returns the
  original invoice — safe against double-Enter/refresh/lost responses.
