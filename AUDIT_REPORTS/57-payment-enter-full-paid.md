# 57 — POS payment: Enter with empty "customer gave" = full paid (2026-12-29)

Nischal: *"In the pos payment section make the how much the customer give
and make the given amount as full paid and not the paid as full and if
user clicks enter it need to be auto make full payment and in the next
page it needs to have the error of number need to be written make it fix"*

Interpretation: the cash "amount received / how much the customer gave"
field forced typing a number. Pressing Enter with it empty should
auto-fill the full payable amount (full paid) and advance; the next page
(Confirm review) must not show a missing-number error / "—".

## Root cause

- Payment step (Step 3) and the checkout sidebar both had an
  "Amount received" field with no placeholder and no empty-Enter
  behaviour: Enter advanced with `amountPaid = ""`.
- Confirm review (Step 4) then rendered `Customer gave: —` and no
  change row — read by the cashier as "number must be written".
- A typed short amount also advanced silently and became due when a
  customer was attached, with no explicit choice.

## Fix

New pure decision helper `frontend/lib/paymentEnter.ts`
(`decideCashEnter` / `fullPaidAmount`), used by both the payment-step
advance and the review confirm:

| Customer gave field | Enter result |
|---|---|
| Empty / 0 / "." | Fill field with grand total (full paid, change 0) and advance to Confirm in the **same** Enter press |
| Exact total | Advance as typed, change 0 |
| More than total | Advance, change calculated |
| Less than total | **Stay** on payment step: "{amount} short — correct the amount, or put the rest on Udharo." + "Use Udharo for the rest" button when a customer is attached. Never silently full-paid, never silently due. |
| Refund / zero total | Advance untouched |

- Field relabelled **"Customer gave" / "ग्राहकले दिएको"** (es: "El
  cliente dio"), placeholder = full grand total, hint explains
  empty Enter = full paid. Same in payment step and checkout sidebar;
  sidebar field Enter also runs the same decision + advance.
- Confirm review safety net: if cash amount is somehow still empty on
  review, Enter fills full paid and submits in that same press
  (`finalizeSale(override)`, payload + idempotency fingerprint use the
  filled amount). A typed short amount on review blocks with the
  shortfall message instead of submitting.
- Review display: cash row always shows paid amount (empty ⇒ grand
  total) and a Change row (Rs 0.00 when full paid) — no "—".
- Backspace back to payment preserves the filled/typed amount
  (existing step-back behaviour, untouched).
- Foreign-currency cash: full-paid fill is in tender currency
  (`collectTotal / fxRate`), shortfall compares converted tender.
- eSewa/FonePay/QR/Card unchanged (already paid-in-full); Udharo
  unchanged (paid-now optional, F7); Split unchanged.

## Behaviour change to note

Short cash no longer advances into due by itself. The cashier either
corrects the amount or explicitly chooses Udharo (customer required) —
the same end state as before, but a deliberate choice with the
shortfall shown. Backend settlement/due logic untouched.

## Tests / recheck

- New `frontend/test/payment-enter.test.ts` **10/10**: empty/0 full
  paid (+ settle exact), exact, overpay change, underpay short,
  refund/zero untouched, FX fill/short/over, POS-page wiring
  (one-Enter fill+advance, review override submit, placeholders),
  payment-step Udharo option, review paid=total/change 0/no dash,
  EN/NE labels + hint.
- Frontend full suite **288/288** (278 + 10; one pre-existing
  source-assertion in checkout-reliability tripped on a variable name
  during recheck — renamed, behaviour unchanged), `tsc --noEmit`
  clean, production build passes.
- Backend full suite: only the pre-existing VM fake-IP
  `desktop.process` failure (198.19.0.2 reachable), unrelated —
  no backend files touched.
- i18n parity **2461/2461/2461** en/es/ne (+1 key
  `pos.useUdharoForRest`; amount-received label/hint/step-hint/
  insufficient-cash strings updated in all three).
- NOT TESTED: shop-device visual/keyboard trial.

## Files

- `frontend/lib/paymentEnter.ts` (new)
- `frontend/app/(app)/pos/page.tsx`
- `frontend/components/pos/PaymentStep.tsx`
- `frontend/components/pos/PaymentReview.tsx`
- `frontend/lib/locales/en.ts`, `frontend/lib/locales/es.ts`,
  `frontend/lib/locales/ne.ts`
- `frontend/test/payment-enter.test.ts` (new)
- `AUDIT_REPORTS/57-payment-enter-full-paid.md`,
  `AUDIT_REPORTS/00-CHECKLIST.md` (point 70)
