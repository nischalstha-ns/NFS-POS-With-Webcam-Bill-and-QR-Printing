# Development

## Layout
- `frontend/` — Next.js app (port 1994 in dev), tests in `frontend/test/`
- `backend/` — Express + Prisma/SQLite API, tests in `backend/test/`
- `print-bridge/`, `updater/`, `packaging/`, `scripts/`, `AUDIT_REPORTS/`

## Run without Docker
```sh
cd backend && npm install && npx prisma migrate deploy && npm run dev   # :4000
cd frontend && npm install && npm run dev                               # :1994
```
The frontend rewrites `/api` to the backend; point `BACKEND_URL` at it if
it is not on the default host. Data defaults to the visible `data/` folder
(`DATABASE_URL` overrides; tests use throwaway files).

## Rules that must not regress
- Nepal payments only for new sales (Cash/Card/eSewa/FonePay/QR/Split/
  Udharo); UPI is legacy-read-only.
- Step-wise Enter checkout; never jump straight to card/review.
- `data/` stays visible/copyable; backup = copy, restore is staged.
- PAN/VAT bill = format only, not IRD-approved, no CBMS claim.
- NodeDR AGPL notices and upstream credit stay (see NOTICE.md).
- Fixes are implemented and tested before being claimed; untested hardware
  paths are marked NOT TESTED in `AUDIT_REPORTS/`.
- Recheck everything together before pushing.

## Tests
See [TESTING.md](TESTING.md). Contribution flow: [CONTRIBUTING.md](CONTRIBUTING.md).
