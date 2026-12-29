# 49 — Phase A + B together (2026-12-29)

Owner approved both phases from report 48 at once. Implemented in three
parallel slices (backend / Phase A frontend / Phase B pages) + integration
(nav wiring, locale parity, shape normalization, exchange-override UI,
expense drawer toggle). Not pushed by this agent; parent pushes.

## Phase A — quick wins
- **Advanced toggle** (Settings > Features, admin, default OFF,
  `advancedFeaturesEnabled`): hides VERI*FACTU tab, Reference Data
  (IFSC/PIN masters + PIN lookup), Online stores (Woo/Shopify +
  announcements), Integrations (API keys/MCP), E-mail reports, Spanish in
  language picker (locale file kept), POS terminal widget. Reversible,
  nothing deleted; direct URL to a hidden tab falls back to first visible
  tab with a notice. Branches/warranty stay hidden as before.
- **Team merge**: nav item removed; team UI (roles/permissions/discount
  cap) now Settings > Staff (`TeamPanel`); `/team` redirects there.
  Old `UsersPanel.tsx` unreferenced (push tool cannot delete; harmless).
- **Exchange validity**: `exchangeValidityDays` setting (default 7,
  0 = unlimited), Settings UI with plain helper text; enforced in POS
  checkout exchange + standalone returns (400
  `EXCHANGE_VALIDITY_EXPIRED`, boundary day allowed); admin override in
  POS (confirm + password again, `exchangeOverride:true`); cashier flag
  alone still blocked; API keys can never override.
- **Dead-stock report** (Reports): 60/90-day toggle, variant-aware rows
  (name/size/color/stock/value locked at cost/days idle/suggested
  discount tiers 10–50%), total locked, CSV export + print.
- **Customer edit + history**: edit modal (name/phone/address, Enter
  save/Esc cancel), history drawer (bills, due payments, returns,
  totals); PATCH phone clash → 409.
- **Easy Mode nav** ~6–8: POS, Inventory, Sales, Customers, Udharo,
  Reports, Day-end, Settings (permission-filtered; cashier sees 6).

## Phase B — important
- **Day-end closing** (`/day-end`) on shifts API: open with opening cash,
  counted cash (auto-saved draft) vs expected, difference in plain
  Nepali/English (short/over/exact), breakdown Cash/eSewa/FonePay/QR/
  Card/Split-cash (split cash already inside CASH — not double-counted),
  sales/bills/expenses totals, print + WhatsApp summary, history.
  `GET /shifts/day-summary` for whole-day figures incl. profit net of
  expenses.
- **Expenses** (`/expenses`): category chips rent/bhada, tea/chiya,
  transport, electricity/bijuli, salary/talab, packaging, other
  (Nepali aliases normalised server-side), big amount, note, date;
  Enter saves + ready for next; today/range summary; edit/delete admin;
  cashier today-only. **"Cash taken from drawer"** toggle writes a shift
  OUT movement so expected cash drops once. Profit reports now show
  `expenses` + `netProfit = grossProfit − expenses` (gross unchanged).
- **Supplier payable book** (`/suppliers`): derived balance
  (non-cancelled PO totals − payments; negative = advance, auto-applied
  to next PO), due-desc list + total, record payment (FIFO allocation,
  named-PO first), payment history, PO `dueAmount` everywhere.
  Note: DRAFT/SENT orders count as payable (order placed = tirna baki).
- **Udharo book** (`/udharo`): all due customers oldest/largest first,
  total + aging buckets (FIFO-derived), record payment (overpay
  blocked), WhatsApp/Viber reminder links with polite Nepali message —
  open-only, never auto-send.

## Data / permissions
One additive migration `20270101000000_phase_ab_expenses_payables`:
`Expense`, `SupplierPayment`, `PurchaseOrder.paidAmount`,
`Customer.address`, `CustomerDuePayment.method`,
`ShopSettings.exchangeValidityDays/advancedFeaturesEnabled`.
Cashier: expense create/list today, day-end, udharo payment. Admin:
expense edit/delete, settings, exchange override. Purchasing perm:
supplier payable. Reports perm: dead stock.

## Tests
- Backend: new `phase-ab.test.js` (full shop story: expenses/permissions,
  payable FIFO/advance, udharo aging, shift close difference −50 +
  breakdown, profit deduction, dead stock, exchange block/override) +
  full suite — only failure is pre-existing VM fake-IP
  `desktop.process` (198.19.x reachable in this VM).
- Frontend: **217/217** (phase-a 17, phase-b 15, nav/i18n parity
  updated), `tsc --noEmit` clean, production build passes (new routes
  /day-end /expenses /suppliers /udharo present).
- i18n parity en/es/ne **2119 keys** (+183 Phase A+B).

## NOT TESTED
Real browser/visual + Easy Mode operator trial, print output,
WhatsApp/Viber handoff on device, live day-end with real drawer cash,
migration on owner's existing shop DB (additive; fresh-DB deploy
exercised by tests). Terminal widget now requires Advanced ON even if
configured (one-line flip in `showTerminalWidget` if unwanted).
`I18nProvider.toggleLanguage` still cycles es if invoked programmatically;
picker hides it when Advanced is off.
