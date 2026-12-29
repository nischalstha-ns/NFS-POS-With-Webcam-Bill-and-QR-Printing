# 58 — Sidebar Note section + Dena Baki (2026-12-29)

Nischal: "Make the note section in the slide bar to write note" +
"In udharo book it needs to have dena Baki section while the exchange
it needs have dena Baki like need to give money".

## Note section
- Collapsible "Note / नोट" CheckoutSection in right checkout sidebar
  (after Payment), badge shows note text, textarea 500 chars,
  Enter = newline (never advances checkout; global handler already
  ignores textarea, plus stopPropagation), Esc returns focus to search.
- Auto-saved in cart draft (restore on refresh), cleared after sale,
  sent as `note` in checkout payload, included in idempotency fingerprint.
- Backend: additive migration `20270105000000_invoice_note`
  (`Invoice.note`), checkout zod trim/max 500, saved on invoice.
- Printed above Thank You footer in HTML 80mm, thermal PDF, A4/A5 PDF
  (terms block), ESC/POS — "Note: …", wrapped; absent = nothing.
- Sales drawer shows note; edit after sale admin/manager only
  (`PATCH /api/invoices/:id/note`, audit `invoice.note`), cashier 403.

## Dena Baki / दिन बाँकी (we owe customer)
- Udharo book tabs: **Lina Baki / लिन बाँकी** (collect, existing) and
  **Dena Baki / दिन बाँकी** (give). Stat cards: lina total, dena total,
  net (lina − dena).
- Balance = `Customer.creditBalance` (existing store credit, renamed
  in UI). Exchange/return refund button now "Dena Baki / दिन बाँकी"
  (refundMode CREDIT unchanged); cash-now and adjust-in-bill unchanged.
- `GET /api/customers/dena-baki`: customers, balance, source bills
  (refundMode CREDIT invoices), WhatsApp inform link, totals + net.
- `POST /api/customers/:id/dena-baki-pay`: caps at balance, audit
  adjustment row, cash payment records shift OUT movement so day-end
  expected cash drops; new dena baki is not cash. Use in next purchase
  via existing creditApplied. Permissions: customers perm.
- Ledger: DENA_BAKI / DENA_BAKI_USED / DENA_BAKI_PAID events, running
  balance = net (lina − dena).

## Tests / recheck
- Backend new `sidebar-note.test.js` 2/2 (note save/trim/limit, edit
  permission cashier 403, print HTML/ESC-POS; exchange→dena 1000,
  list, pay 400 cash, remaining 600, ledger types).
- Backend full 211/212 (only pre-existing VM fake-IP desktop.process).
- Frontend 293/293, tsc clean, production build passes, i18n parity
  via test suite (en/es/ne keys added together).
- NOT TESTED: shop-device visual, real printer, WhatsApp handoff.
