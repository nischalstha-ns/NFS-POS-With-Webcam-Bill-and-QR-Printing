# 40 — System-wide audit: discovery & inventory (2026-12-26)

Scope: complete deep audit per owner prompt. Cluster reports: `40a` backend/security/DB,
`40b` frontend modules, `40c` POS/Codes vertical E2E, `40d` infra/PWA/printing.
Final synthesis: `41-system-audit-final.md`. Prior reports 00–39 built on, current state re-verified.

## Architecture
- **Frontend**: Next.js (App Router, React, TypeScript), PWA (manifest + service worker,
  offline shell), i18n en/es/ne (1797 keys each, parity verified), keyboard-first UX
  (Enter state machine in POS, global shortcuts, `?` help). 18 pages: landing, login,
  onboarding, dashboard, POS, inventory, purchasing, customers, sales, orders, reports,
  codes, team, branches, warranty, settings, customer display, customer portal `/me/[token]`.
- **Backend**: Express 5 + Prisma + SQLite (offline-first, local shop device), 27 route files
  (~179 handlers), ~50 lib services, MCP server (HTTP + stdio, scope-gated), roles
  admin/cashier/franchisor + 7 granular permissions. Version 1.7.0 both tiers.
- **Database**: 43 Prisma models, 28 migrations (incl. `20261229000000_return_shift_id`
  added by this audit), 31 relations, 25 unique constraints. WAL mode.
- **Payments (Nepal only)**: Cash, Card, eSewa, FonePay, QR (static merchant QR set by
  admin in Settings, cashier-confirmed, fully offline), Split. UPI removed for new sales;
  legacy UPI rows remain readable.
- **Codes Center**: permanent NFS-001 codes, Code128/39, EAN-13/8, UPC-A/E (GTIN-only),
  QR, bulk selection, print center (A4/A5/A3/Letter/Legal/custom/roll), vector PDF,
  persistent print queue + append-only history, host print-bridge (CUPS/Windows).
- **Deployment**: Docker Compose (backend, frontend, updater, Caddy HTTPS profile,
  cloudflared profiles, low-end 2GB profile), zero-setup launchers `NFS-POS.bat` /
  `start.sh`, one-line quickstart from owner's GitHub, CasaOS + deb + tray packaging,
  Vercel frontend-only shell (backend local by design).

## Module / feature inventory
| Area | Modules |
|---|---|
| Core | Auth/Users/Roles/Permissions, Dashboard, Settings (shop, payments incl. Nepal QR, users, integrations, sync, email, invoice, reference data, updates, VERI*FACTU) |
| Selling | POS Checkout (scanner/search/cart/payment review/split/exchange), Sales/Invoices/Returns, Orders (board, collect), Customers (dues, loyalty), Shifts (API; **no UI**), Customer Display, Customer Portal |
| Stock | Inventory/Products/Variants/Serials, Purchasing/Suppliers/PO receive, Branches/Transfers/Hub sync, Warranty |
| Codes | All Codes, Print Center, Print Queue, Code History, Printer Management, Templates, reserve-QR |
| Insight | Reports/Analytics/Exports, email reports, scheduler |
| Integration | External API + API keys, MCP tools, inbound/outbound webhooks, Woo/Shopify order intake, terminal, FX rates, mailer/SMTP |
| Platform | PWA/offline, print-bridge, launchers/installers, backup/restore (desktop datastore), updater sidecar |

## Dead / duplicated / disconnected (verified)
- `frontend/components/SidebarNfsQr.tsx` — null stub (snapshot push cannot delete; needs GitHub-UI delete).
- `backend/src/lib/upi.js`, `frontend/components/pos/UpiQr.tsx` — comment/null stubs after UPI removal.
- Team page vs Settings→Staff: duplicate user management surfaces.
- Shifts: full backend API + README claim, **no frontend UI** (biggest gap).
- No UI for: customer edit, due-payment history, top-loyalty, branch delete, warranty list.
- Print-bridge Docker wiring claimed in its README does not exist in compose/backend (see 40d).
- deb/CasaOS packaging still references upstream images/names incoherently (see 40d).
- Zero placeholder buttons/TODOs found in frontend scope; 143 frontend API calls all map to backend routes.
