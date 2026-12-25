// Pure checkout state machine for the POS payment-review flow (audit 30).
// No DOM, no React — the POS page owns side effects and interprets `action`:
//
//   none         — nothing to do (state may still have changed)
//   open-review  — show the full-screen payment review overlay
//   close-review — hide the review overlay, cart/customer/payment untouched
//   submit       — run checkout exactly once (page adds checkoutKey + lock)
//   reset        — clear cart/draft/customer and refocus search
//   edit-entry   — Backspace pressed while review cash-entry digits are active:
//                  delete one entry digit, stay in review
//
// Safety rules frozen in AUDIT_REPORTS/30-pos-audit.md:
//  * CONFIRM submits only from PAYMENT_REVIEW, and never on key-repeat, so a
//    scanner/search Enter (which never reaches CONFIRM — the scan detector and
//    the search handler own those) can never finalize a sale, and holding
//    Enter down cannot double-submit.
//  * BACKSPACE closes review only from PAYMENT_REVIEW, never while editing a
//    text field, and first edits digits typed inside review.
//  * OPEN_REVIEW requires canFinalize (page-computed: something to collect,
//    refund, or clear) and a state where opening review makes sense.

export type CheckoutState =
  | "IDLE"
  | "PRODUCT_SEARCH"
  | "PRODUCT_SELECTED"
  | "CART_READY"
  | "PAYMENT_REVIEW"
  | "PAYMENT_PROCESSING"
  | "PAYMENT_SUCCESS"
  | "PAYMENT_FAILED";

export type CheckoutAction =
  | "none"
  | "open-review"
  | "close-review"
  | "submit"
  | "reset"
  | "edit-entry";

export type CheckoutEvent =
  /** Cashier started typing in / focusing the product search. */
  | { type: "SEARCH_STARTED" }
  /** Search closed/cleared; hasCart says whether a bill is in progress. */
  | { type: "SEARCH_ENDED"; hasCart: boolean }
  /** A search result is highlighted/chosen but not yet added. */
  | { type: "PRODUCT_SELECTED" }
  /** A product was added to the cart (scan, search Enter, click). */
  | { type: "PRODUCT_ADDED" }
  /** Cart contents changed (qty edit, remove, discount, returns…). */
  | { type: "CART_CHANGED"; hasItems: boolean }
  /** Cart became empty (alias of CART_CHANGED{hasItems:false}). */
  | { type: "CART_EMPTIED" }
  /** Cashier Enter / Review button. canFinalize is page-computed. */
  | { type: "OPEN_REVIEW"; canFinalize: boolean }
  /** Backspace key. editable = focus is in a text field; reviewEntryActive =
   *  digits have been typed inside review to set cash received. */
  | { type: "BACKSPACE"; editable?: boolean; reviewEntryActive?: boolean }
  /** Enter inside review. repeat = OS key-repeat (held key). */
  | { type: "CONFIRM"; repeat?: boolean }
  | { type: "SUBMIT_SUCCEEDED" }
  | { type: "SUBMIT_FAILED" }
  /** Manager-password prompt (returns/refund) was cancelled. */
  | { type: "PASSWORD_CANCELLED" }
  | { type: "ESCAPE"; hasCart?: boolean }
  | { type: "RESET" };

export interface CheckoutTransition {
  state: CheckoutState;
  action: CheckoutAction;
}

export const INITIAL_CHECKOUT_STATE: CheckoutState = "IDLE";

const stay = (state: CheckoutState): CheckoutTransition => ({ state, action: "none" });
const go = (state: CheckoutState, action: CheckoutAction = "none"): CheckoutTransition => ({
  state,
  action,
});

/** States from which OPEN_REVIEW may open the overlay (given canFinalize).
 *  IDLE is included because a return-only / due-only bill (no cart items)
 *  still finalizes from IDLE — canFinalize is the real gate there.
 *  PRODUCT_SEARCH is excluded: Enter in search selects a product, it must
 *  never open review. PAYMENT_FAILED is included so a failed submit can be
 *  retried through review (CONFIRM itself only fires from PAYMENT_REVIEW). */
export const REVIEW_OPENABLE_STATES: readonly CheckoutState[] = [
  "IDLE",
  "PRODUCT_SELECTED",
  "CART_READY",
  "PAYMENT_FAILED",
];

export function transition(state: CheckoutState, event: CheckoutEvent): CheckoutTransition {
  switch (event.type) {
    case "SEARCH_STARTED":
      // Typing a search never interrupts review / an in-flight submit.
      if (state === "PAYMENT_REVIEW" || state === "PAYMENT_PROCESSING" || state === "PAYMENT_SUCCESS") {
        return stay(state);
      }
      return go("PRODUCT_SEARCH");

    case "SEARCH_ENDED":
      // Also from PRODUCT_SELECTED: adding from search leaves search state
      // before the page reports the search closed.
      if (state !== "PRODUCT_SEARCH" && state !== "PRODUCT_SELECTED") return stay(state);
      return go(event.hasCart ? "CART_READY" : "IDLE");

    case "PRODUCT_SELECTED":
      if (state === "PRODUCT_SEARCH" || state === "IDLE" || state === "CART_READY") {
        return go("PRODUCT_SELECTED");
      }
      return stay(state);

    case "PRODUCT_ADDED":
      // A scan/click during review or processing must not disturb the bill
      // being paid; the page decides whether to surface it. After a failure
      // the cart is editable again, so adding moves back to a ready state.
      if (state === "PAYMENT_REVIEW" || state === "PAYMENT_PROCESSING" || state === "PAYMENT_SUCCESS") {
        return stay(state);
      }
      return go("PRODUCT_SELECTED");

    case "CART_CHANGED":
      if (state === "PAYMENT_REVIEW" || state === "PAYMENT_PROCESSING" || state === "PAYMENT_SUCCESS") {
        return stay(state);
      }
      if (state === "PRODUCT_SEARCH") return stay(state); // still searching
      return go(event.hasItems ? "CART_READY" : "IDLE");

    case "CART_EMPTIED":
      if (state === "PAYMENT_PROCESSING" || state === "PAYMENT_SUCCESS") return stay(state);
      if (state === "PAYMENT_REVIEW" || state === "PAYMENT_FAILED") return go("IDLE", "close-review");
      return go("IDLE");

    case "OPEN_REVIEW":
      if (!event.canFinalize) return stay(state);
      if (!REVIEW_OPENABLE_STATES.includes(state)) return stay(state);
      return go("PAYMENT_REVIEW", "open-review");

    case "BACKSPACE": {
      if (state === "PAYMENT_FAILED") {
        // Failure keeps the review overlay up (with the error); Backspace
        // there behaves like cancelling review, unless editing a field.
        if (event.editable) return stay(state);
        if (event.reviewEntryActive) return go(state, "edit-entry");
        return go("CART_READY", "close-review");
      }
      if (state !== "PAYMENT_REVIEW") return stay(state);
      if (event.editable) return stay(state); // normal text editing
      if (event.reviewEntryActive) return go(state, "edit-entry");
      // Cancel review only — cart, customer and payment fields are preserved.
      return go("CART_READY", "close-review");
    }

    case "CONFIRM":
      if (state !== "PAYMENT_REVIEW" || event.repeat) return stay(state);
      return go("PAYMENT_PROCESSING", "submit");

    case "SUBMIT_SUCCEEDED":
      if (state !== "PAYMENT_PROCESSING") return stay(state);
      return go("PAYMENT_SUCCESS", "reset");

    case "SUBMIT_FAILED":
      if (state !== "PAYMENT_PROCESSING") return stay(state);
      // Cart + review overlay stay; page shows the error and the cashier
      // re-opens review (OPEN_REVIEW) to retry, or Backspaces out.
      return stay("PAYMENT_FAILED");

    case "PASSWORD_CANCELLED":
      // Cancelling the manager-password prompt returns to review so the
      // cashier can retry or back out — it never submits or clears.
      if (state === "PAYMENT_PROCESSING") return go("PAYMENT_REVIEW", "open-review");
      return stay(state);

    case "ESCAPE":
      if (state === "PAYMENT_REVIEW" || state === "PAYMENT_FAILED") {
        return go("CART_READY", "close-review");
      }
      if (state === "PRODUCT_SEARCH") return go(event.hasCart ? "CART_READY" : "IDLE");
      if (state === "PRODUCT_SELECTED") return go("CART_READY");
      return stay(state);

    case "RESET":
      // Never reset under an in-flight submit.
      if (state === "PAYMENT_PROCESSING") return stay(state);
      return go("IDLE", "reset");
  }
}

/** Alias with a less generic name for page code. */
export const checkoutTransition = transition;

export function isReviewState(state: CheckoutState): boolean {
  return state === "PAYMENT_REVIEW" || state === "PAYMENT_FAILED";
}

/**
 * Map a raw key inside the review overlay to a machine event, or null when
 * the key is not a review control key. The page still owns digit entry,
 * method-switch keys (F2/F3/F4) and editable-field handling; it passes the
 * context flags through so BACKSPACE/CONFIRM rules stay in one place.
 */
export function decideReviewKey(
  key: string,
  opts: { repeat?: boolean; editable?: boolean; reviewEntryActive?: boolean } = {}
): CheckoutEvent | null {
  if (key === "Enter") return { type: "CONFIRM", repeat: !!opts.repeat };
  if (key === "Backspace") {
    return {
      type: "BACKSPACE",
      editable: !!opts.editable,
      reviewEntryActive: !!opts.reviewEntryActive,
    };
  }
  if (key === "Escape") return { type: "ESCAPE" };
  return null;
}
