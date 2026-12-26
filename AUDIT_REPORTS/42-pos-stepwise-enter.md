# 42 — POS step-wise Enter flow

Date: 2026-12-27 · Status: PASSED (unit + build; real-browser NOT TESTED)

Nischal, live at `localhost:1994/pos`: "Cart is empty. Scan a product to
begin. IN POS SECTION AND MAKE THE ENTER KEY NOT DIRECTLY GO TO THE CARD
PAGE IT NEED TO BE STEP WISE NOT DIRECTLY GO TO THE REVIEW PAYMENT PAGE
MAKE IT VERIFY AND MAKE IT BETTER AND EASY TO USE"

## Root cause

1. One Enter jumped straight to payment review: search Enter (empty query),
   cart-line Enter, bare cashier Enter and the "Review payment (Enter)"
   button all dispatched `OPEN_REVIEW`, which the machine accepted from
   IDLE / PRODUCT_SELECTED / CART_READY. Payment-method/amount selection
   lived in the sidebar, so review was the first deliberate screen.
2. Empty-cart Enter failed silently: `openReview()` returned early when
   `!canFinalize` with no feedback, and the finalize button was disabled —
   the cashier saw only the static "Cart is empty" line and no response
   to Enter.

## Step design (implemented)

| Step | Screen | Enter | Backspace / Esc |
|---|---|---|---|
| 1 Products | Main POS, search/scan | Adds highlighted/scanned product; Enter on empty search advances to Step 2 (only if something to bill, else hint) | — |
| 2 Cart | Main POS, cart focused | Advances to Step 3 | Back to Step 1 (search focus) |
| 3 Payment | Full-screen method + amount | Advances to Step 4 (invalid split blocked in place) | Back to Step 2 cart (Backspace only when not editing digits / field empty) |
| 4 Confirm | Full-screen huge-total review | Confirms payment exactly once | Back to Step 3 payment |

- Visible indicator `1 Products → 2 Cart → 3 Payment → 4 Confirm` with
  current step highlighted + per-step keyboard hint, on the main screen
  and both overlays (`components/pos/CheckoutSteps.tsx`).
- Empty bill (no cart, no returns, no due): Enter/click only shows the
  "Cart is empty. Scan a product to begin." hint banner + toast and
  refocuses search. Never opens payment/review. Return-only and due-only
  bills still advance (canFinalize gate unchanged).
- Step 3 (`components/pos/PaymentStep.tsx`): Cash/eSewa/FonePay/QR/Card/
  Split buttons, F2–F6 shortcuts, arrow keys cycle methods, cash amount
  input auto-focused with change/shortfall live, split amount inputs with
  remaining/valid feedback, Nepal static-QR panel, card terminal widget.
- Scanner Enter only adds, never advances (detector unchanged; scanner
  disabled in Steps 3–4). Idempotency checkoutKey, split, Nepal QR,
  exchange/returns, cart draft all preserved — finalize path untouched.
- Focus per step: Step 2 first/active cart line, Step 3 amount input
  (cash) or selected method button, Step 4 review dialog; stepping back
  restores cart-line/search focus.

## Machine changes (`frontend/lib/checkoutMachine.ts`)

- New states `CART_REVIEW` (Step 2), `PAYMENT_METHOD` (Step 3);
  `checkoutStep()` maps states to 1–4.
- New `ADVANCE` event (one step; `hint-empty` when `!canFinalize`;
  `canAdvance:false` blocks Step 3→4) and `STEP_BACK` (one step back).
- `OPEN_REVIEW` now legal only from `PAYMENT_METHOD` / `PAYMENT_FAILED`
  retry — direct cart→review jumps are impossible in the machine.
- BACKSPACE/ESCAPE step back one step (review→payment→cart→products),
  review digit-entry editing preserved.
- `posKeyboard` search/cart Enter action renamed `open-review` → `advance`.

## Files changed

- `frontend/lib/checkoutMachine.ts` (step-wise machine)
- `frontend/lib/posKeyboard.ts` (Enter = advance)
- `frontend/components/pos/CheckoutSteps.tsx` (new indicator)
- `frontend/components/pos/PaymentStep.tsx` (new Step 3 screen)
- `frontend/components/pos/PaymentReview.tsx` (Step 4 indicator, Back label)
- `frontend/app/(app)/pos/page.tsx` (advance/back wiring, payment keyboard,
  empty hint, indicator, Continue button)
- `frontend/lib/locales/{en,es,ne}.ts` (+18 keys, hints updated; parity 1810)
- `frontend/test/checkout-machine.test.ts`, `frontend/test/pos-keyboard.test.ts`
- `AUDIT_REPORTS/42-pos-stepwise-enter.md`, `AUDIT_REPORTS/00-CHECKLIST.md`

## Tests executed

- Frontend suite: **159/159 pass** (was 155; +4 net new stepwise tests:
  ADVANCE step sequence, empty-cart hint, OPEN_REVIEW no-direct-jump,
  STEP_BACK one-step walk, checkoutStep mapping, rewritten step-wise
  Enter workflow through real scan detector: empty Enter hints → scan
  adds → Enter cart → Enter payment → Backspace cart → Enter payment →
  Enter confirm → Backspace payment → Enter confirm → final Enter
  submits exactly once, repeat/processing Enters blocked).
- `tsc --noEmit` clean. Production build passes (24 routes, /pos included).
- ESLint on touched files: only pre-existing page issues (sound-effect
  setState error, unused Star/maxRedeemable warnings — untouched lines).
- Locale parity en/es/ne = 1810/1810/1810.

## NOT TESTED

Real browser interaction on the shop device (focus order, overlay layout,
scanner hardware) — no browser in this VM. Owner check: empty Enter hint,
scan → Enter → Enter → Enter → Enter completes one sale, Backspace walks
back step by step.
