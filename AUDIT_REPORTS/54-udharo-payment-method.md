# 54 — Explicit Udharo payment method (2026-12-29)

Nischal: "PAYMENT MA UDHARO VANARA XAINA" — payment ma Udharo bhanne option thiyena; udharo implicit matra hunthyo (amountPaid < total + customer). Aba explicit, sajilo option chha. Not pushed by subagent; parent pushes after recheck.

## UX
- **Udharo / उधारो button** (NotebookPen icon, aru bhanda thulo; Easy Mode ma 64px) PaymentStep (Step 3), checkout sidebar payment section, PaymentReview (Step 4) ma. Selected state brand fill + aria-pressed.
- **Keyboard F7** (F2 Cash, F3 eSewa, F4 FonePay, F5 QR, F6 Card, F7 Udharo) — main screen, Step 3, Step 4 sabai ma; hints + ShortcutHelp updated. SPLIT selected huda F-keys no-op (existing behaviour), button sadhai chalchha.
- **Customer chhaina bhane:** plain message (en/es/ne) + thulo "Add customer" button; sidebar/F7 bata customer section khulchha (drawer sano screen ma), phone field focus; PaymentStep bata cart step farkera picker focus. Advance/submit block huncha tehi message sahit.
- **Customer chha bhane:** shared UdharoPanel — "Udharo for {name}", paid-now input optional (khali/0 = purai udharo), **due amount thulo**, due date (`creditDueDays`, default 30 din), paid-now > 0 bhaye tender selector (Cash default + Card/enabled Nepal methods), overpaid error, credit-limit warning (existing due + new due > limit; warning matra, backend 409 authoritative).
- **PaymentReview:** Udharo label, Customer, Paid now (+tender), Udharo due (strong), Due date rows; no-customer/overpaid/over-limit alerts; review digit entry le paid-now edit garchha.
- Submit: `paymentMethod:"UDHARO"`, `amountPaid`=paid-now, `udharoPaidMethod` paid-now>0 huda matra; checkout fingerprint (idempotency) ma samel; success toast "{amount} udharo due"; cart draft ma method+paid-now+tender persist/restore.
- Display everywhere: enumLabels, sales payment filter, types, settle (paid-now tender, baki dueNow, change hudaina), sidebar footer due line.

## Backend semantics
- `POST /api/invoices` `paymentMethod:'UDHARO'`, optional `amountPaid` (default 0), optional `udharoPaidMethod: CASH|CARD|ESEWA|FONEPAY|QR` (default CASH). `paymentMethod` String column — **migration chahiyena**, historical rows ustai.
- Customer mandatory: nabhae **400 `UDHARO_CUSTOMER_REQUIRED`**.
- `amountPaid` 0..payable (partial milchha); purano due pani tirne (`duePaid`) bhaye amountPaid le tyo pani cover garna milchha capped, goods-first allocation. **Overpay reject: 400 `UDHARO_OVERPAYMENT`**, changeDue sadhai 0.
- `dueAmount = payable − goods ma applied paid`; credit limit **409 `CREDIT_LIMIT_EXCEEDED`** ra dueDate logic (explicit > creditDueDays > 30d) ustai; customer totalDue update; udharo book ma dekhchha.
- Invoice `paymentMethod='UDHARO'` distinct record. Paid-now portion (goods + purano due) **euta InvoicePayment row `udharoPaidMethod` ma** — kahile UDHARO row bandaina; purai udharo (0 paid) ma payment row chhaina. Paid-now tender ma Nepal method enablement lagchha (disabled FonePay → 400).
- Reject: split allocations **400 `UDHARO_SPLIT_CONFLICT`** (split leg UDHARO zod fail), card terminal **400 `UDHARO_TERMINAL_CONFLICT`**, refund bill **400 `UDHARO_REFUND_BILL`**. Split/refund/external-MCP/order-collect le UDHARO lina mildaina (credit ho, tender hoina). Implicit cash-shortfall due ma code `DUE_CUSTOMER_REQUIRED` thapiyo.
- Receipt/PDF/ESC-POS: "Payment: Udharo" + Balance Due (paid-now tender print ma dekhidaina — print routes le payment rows load gardaina, pre-existing).

## Day-end / reports
- Collected totals InvoicePayment rows bata — due portion excluded, paid-now afnai method ma count. Stray UDHARO rows defensive skip; paymentBreakdown ma UDHARO bucket kahile audaina.
- Legacy fallback fix: row-less UDHARO bill le shifts/day-summary/reconciliation ma collected paisa invent gardaina (due `newDue` ma dekhchha). Aru method ko historical behaviour ustai.
- Sales filter `?payment=udharo` chalchha; analytics ma UDHARO distinct.

## Tests / recheck
- Backend new `test/udharo-payment.test.js` 2/2: contract, no-customer ×3, split conflict, full udharo, partial cash/eSewa, disabled tender, overpay, credit limit 409, historical unchanged, udharo+purano due clearing, sales filter/analytics, exact day-end/shift/reconciliation totals (billed 8000, collected 4550, newDue 3950, expectedCash float+3300).
- Frontend new `test/udharo-payment.test.ts` 9/9: method list, F7, validation, limit warning, due date, settle, label/parity, draft round-trip, wiring.
- **Full recheck (parent): frontend 277/277, tsc clean, production build passes, i18n parity 2458/2458/2458 en/es/ne (+12 keys), backend full suite only pre-existing VM fake-IP `desktop.process` failure (198.19.0.2 reachable).**
- NOT TESTED: shop-device visual/Easy Mode operator trial, receipt print.

## Files
Backend: `backend/src/lib/nepalPayments.js`, `backend/src/lib/checkout.js`, `backend/src/lib/reports.js`, `backend/src/routes/shifts.js`, `backend/test/udharo-payment.test.js` (new)
Frontend new: `frontend/lib/udharo.ts`, `frontend/components/pos/UdharoPanel.tsx`, `frontend/test/udharo-payment.test.ts`
Frontend edited: `frontend/app/(app)/pos/page.tsx`, `frontend/app/(app)/sales/page.tsx`, `frontend/app/globals.css`, `frontend/components/pos/PaymentStep.tsx`, `frontend/components/pos/PaymentReview.tsx`, `frontend/components/ShortcutHelp.tsx`, `frontend/lib/types.ts`, `frontend/lib/nepalPayments.ts`, `frontend/lib/settle.ts`, `frontend/lib/cartDraft.ts`, `frontend/lib/enumLabels.ts`, `frontend/lib/salesFilters.ts`, `frontend/lib/locales/{en,es,ne}.ts`
Reports: `AUDIT_REPORTS/54-udharo-payment-method.md`, `AUDIT_REPORTS/00-CHECKLIST.md` (point 67)
