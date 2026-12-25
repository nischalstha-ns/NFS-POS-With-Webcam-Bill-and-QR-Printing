# 32 — Smart POS Checkout: frontend pure-library cluster

Date: 2026-12-25 · Scope: pure libs + hooks + types + locales + unit tests
only. `app/(app)/pos/page.tsx` was NOT edited by this cluster (parent
integrates it); nothing pushed.
Status: **PASSED** (86/86 frontend tests, `tsc --noEmit` clean at time of
writing, eslint clean on touched files).

## Delivered

1. **`lib/checkoutMachine.ts`** (new) — pure state machine per audit 30.
   States `IDLE, PRODUCT_SEARCH, PRODUCT_SELECTED, CART_READY,
   PAYMENT_REVIEW, PAYMENT_PROCESSING, PAYMENT_SUCCESS, PAYMENT_FAILED`;
   `transition(state, event) -> {state, action}`, action ∈
   `none|open-review|close-review|submit|reset|edit-entry`. Events:
   `SEARCH_STARTED, SEARCH_ENDED{hasCart}, PRODUCT_SELECTED, PRODUCT_ADDED,
   CART_CHANGED{hasItems}, CART_EMPTIED, OPEN_REVIEW{canFinalize},
   BACKSPACE{editable,reviewEntryActive}, CONFIRM{repeat},
   SUBMIT_SUCCEEDED, SUBMIT_FAILED, PASSWORD_CANCELLED, ESCAPE{hasCart?},
   RESET`. Rules enforced: CONFIRM submits only from `PAYMENT_REVIEW` and
   never on repeat; BACKSPACE closes review only from review (or failed),
   never while editing a field, and first edits review cash-entry digits
   (`edit-entry`); `OPEN_REVIEW` requires `canFinalize` and state ∈
   `IDLE|PRODUCT_SELECTED|CART_READY|PAYMENT_FAILED` (IDLE covers
   return/due-only bills; `PRODUCT_SEARCH` excluded so search Enter can
   never open review). Failure → `PAYMENT_FAILED` (overlay stays, retry via
   `OPEN_REVIEW` → CONFIRM, or Backspace out); password-cancel from
   processing returns to review; RESET is refused while processing;
   success returns action `reset`. Helpers: `checkoutTransition` alias,
   `INITIAL_CHECKOUT_STATE`, `REVIEW_OPENABLE_STATES`, `isReviewState`,
   `decideReviewKey(key, opts)`.
2. **`lib/scanDetector.ts`** (extended, backward compatible) —
   `detector.poll(time)`: no-suffix flush when buffer ≥
   `NO_SUFFIX_MIN_LENGTH` (4), average gap ≤ `NO_SUFFIX_MAX_AVG_GAP_MS`
   (30), idle ≥ `NO_SUFFIX_IDLE_MS` (140); human typing never flushes; a
   flush starts the post-scan quiet window so a late suffix Enter is
   swallowed. `shouldIgnoreDuplicateScan(code, time, last)` +
   `DUPLICATE_SCAN_WINDOW_MS` (250; same code at <250 ms ignored, re-scan
   after that adds quantity). `hooks/useBarcodeScanner.ts` polls every
   50 ms only while enabled, preserving `stripFromField` (tracks last
   keydown target); `onScan`/`onManualEnter` signatures unchanged. The
   duplicate guard is exported for the page (camera + wedge share it);
   the hook itself does not apply it.
3. **`lib/quote.ts`** — per-line manual discount in the frozen order
   standing → item → cart (prorated) → loyalty. `CartItem.discountType/
   discountValue`; percent = % of line total, amount = money off the line
   total (not per unit), clamped to the line. `Quote` gains
   `itemDiscountAmount` and `cartDiscountAmount`;
   `discountAmount = item + cart`. Helper `manualItemDiscount(lineBase,
   type, value)`. No item discounts ⇒ figures identical to the previous
   engine (unit-tested, incl. GST proration). Import of `./format` gained
   the `.ts` extension (as `settle.ts` already had) so node tests can load
   it.
4. **`lib/settle.ts`** — split tender: optional `payments:
   [{method, amount}]` on `SettleInput` (split mode also when
   `paymentMethod === "SPLIT"`); outputs gain `splitValid, splitTotal,
   splitRemaining` (= collect − applied allocations). Non-cash may not
   exceed the collect total (invalid, excess never surfaces as change);
   change only from cash over-tender; under-allocation leaves
   `splitRemaining`/`shortNow` for due. On a gross-refund bill split is
   invalid and allocations are ignored entirely (they cannot inflate the
   refund). `SPLIT` with no allocations while money is owed is invalid.
   Non-split outputs unchanged (existing settle tests pass untouched);
   outside split mode `splitValid=true, splitTotal=0,
   splitRemaining=collectTotal`. Types `SplitPayment`, `SettleResult`
   exported.
5. **`lib/cartDraft.ts`** (new) — versioned (`CART_DRAFT_VERSION=1`,
   key `nfs-pos-cart-draft`, 24 h TTL) localStorage draft: cart snapshots
   (product+variant+serials+item discount), customer id/name/phone,
   GSTIN, cart discount, payment method, amount paid, split payments,
   return lines, points, use-credit, refund mode. Pure
   `serializeCartDraft(input, now?)` / `parseCartDraft(raw, now?)`
   (accepts string or parsed value; corrupt JSON, wrong version, expired
   or all-lines-invalid ⇒ `null`, never throws; individual invalid lines
   dropped, fields normalized) + `hasDraftContent` and thin
   `saveCartDraft/loadCartDraft/clearCartDraft` wrappers.
   `DraftReturnLine` mirrors ReturnPanel's `ReturnDraftLine` (optional
   fields) so the page can round-trip its return lines.
6. **`lib/paymentSound.ts`** — `playScanFeedback(ok)`: high 1320 Hz blip
   on accepted scan, lower 220 Hz double-buzz on rejected code; respects
   the master payment-sound toggle and the separate persisted
   `scanBeepEnabled()/setScanBeepEnabled()` preference (default on, key
   `nfs-pos-scan-beep`).
7. **`lib/types.ts`** — `PaymentMethod` gains `"SPLIT"`; new
   `InvoicePayment {method: CASH|UPI|CARD, amount}`; `Invoice.paymentMethod:
   PaymentMethod` and `Invoice.payments?: InvoicePayment[]`; `CartItem`
   discount fields; `InvoiceItem` optional discount echo fields.
8. **Locales en/es/ne** — 31 new `pos.*` keys added with exact parity
   (1742 keys each, verified by script): `reviewTitle, totalPayable,
   confirmPayment, cancelReturn, itemsCount ({count}), customerLabel,
   paymentMethodLabel, insufficientCash ({amount}), splitPayment,
   splitRemaining ({amount}), splitInvalid, itemDiscount, lastScanned,
   scanBeepOn, scanBeepOff, draftRestored, clearDraft, suggestions,
   frequent, recent, searchHint, reviewHint, paymentFailedRetry,
   customerSearchPlaceholder, visitsDueCredit ({visits}/{due}/{credit}),
   selectCamera, defaultCamera, upiConfirmNote, cardConfirmNote,
   refundPayable, enterToReview`. Reused instead of adding duplicates:
   `pos.amountReceived`, `pos.change`, `pos.walkIn`. Spanish and Nepali
   (Devanagari) translations included. Wording moved to the review flow
   in all three: `pos.subtitle` (Enter reviews payment),
   `pos.finalizeSale` = "Review payment (Enter)" equivalents,
   `pos.processReturn`/`pos.collectDue` likewise "Review … (Enter)".

## Tests

- `test/checkout-machine.test.ts` (new, 8 tests): OPEN_REVIEW gating,
  CONFIRM-only-in-review + repeat, BACKSPACE editable/entry rules,
  search/add/cart lifecycle, success/failure/retry, password-cancel,
  escape/reset, `decideReviewKey`, and the **14-step Enter workflow**
  simulated through the real `ScanDetector` + machine (scan Enter adds →
  cashier Enter opens review → held-Enter repeat no submit → Backspace
  preserves cart → Enter reopens → entry-digit Backspace edits → final
  Enter submits once → repeat/extra Enters no second submit → success
  reset → IDLE).
- `test/pos-libs.test.ts` (new, 22 tests): quote item discount (order,
  clamps, backward-compat figures, loyalty), settle split (exact, cash
  change, non-cash-over invalid, under-allocation, due, gross-refund
  invalid, empty/bad allocations, non-split unchanged), cartDraft
  round-trip/expiry-boundary/corrupt-safety/normalization, detector
  `poll` (flush, human-typing/slow/short never flush, late suffix
  swallowed) + duplicate guard boundaries, scan-beep defaults.
- Full frontend suite: **86/86 pass** (existing test files untouched and
  green). `npx tsc --noEmit`: clean (including the parent's in-progress
  POS page at check time). Eslint on touched files: clean.

## Honest limitations / notes for integration

- Item-discount **amount is per line total**, not per unit — backend
  pricing must match this exactly (contract note for phase 31/33).
- Split validity is a UI gate: the page must block submit when
  `splitValid` is false; settle still returns pool figures for display.
- Draft snapshots can be stale (price/stock); server recomputes at
  checkout, as with a live cart. Expiry is 24 h from `savedAt`.
- `poll()` flush uses average gap ≤30 ms: an extremely fast human burst
  of ≥4 chars at scanner speed would flush — same inherent HID ambiguity
  as suffix detection, mitigated by the stricter threshold.
- Sound/beep and localStorage wrappers are browser-only by nature;
  unit tests cover defaults/no-throw, not audible output — NOT TESTED on
  real hardware/speakers, nor with a real no-suffix scanner.
