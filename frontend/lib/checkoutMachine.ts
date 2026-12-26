// Pure step-wise checkout state machine for the POS (audit 42).
// No DOM, no React — the POS page owns side effects and interprets `action`:
//
//   none          — nothing to do (state may still have changed)
//   hint-empty    — Enter pressed with nothing to bill: show the
//                   "Cart is empty. Scan a product to begin." hint, stay put
//   focus-cart    — entered Step 2 (cart review): focus the first cart line
//   focus-search  — back at Step 1 (product entry): focus the search field
//   open-payment  — entered Step 3: show the payment method/amount screen
//   close-payment — left Step 3 back to Step 2 (cart review)
//   open-review   — entered Step 4: show the full-screen payment review
//   close-review  — left Step 4 back to Step 3 (payment), nothing cleared
//   submit        — run checkout exactly once (page adds checkoutKey + lock)
//   reset         — clear cart/draft/customer and refocus search
//   edit-entry    — Backspace pressed while review cash-entry digits are
//                   active: delete one entry digit, stay in review
//
// Step-wise Enter contract (Nischal, 2026-12-27 — Enter must NOT jump
// straight to the payment-review/card page):
//   Step 1 Products  scan/search Enter adds a product, never advances.
//                    Cashier Enter (empty search) advances to Step 2 only
//                    when there is something to bill; on an empty cart it
//                    only shows the scan-to-begin hint.
//   Step 2 Cart      qty/discount/customer review; Enter advances to Step 3.
//   Step 3 Payment   method (Cash/eSewa/FonePay/QR/Card/Split) + amount
//                    received/change; Enter advances to Step 4.
//   Step 4 Confirm   huge-total review; final Enter submits exactly once.
// Backspace/Esc goes back exactly ONE step, preserving cart, customer,
// discount and payment fields. CONFIRM submits only from PAYMENT_REVIEW and
// never on key-repeat, so a scanner/search Enter can never finalize a sale
// and holding Enter down cannot double-submit.

export type CheckoutState =
  | "IDLE"
  | "PRODUCT_SEARCH"
  | "PRODUCT_SELECTED"
  | "CART_READY"
  | "CART_REVIEW"
  | "PAYMENT_METHOD"
  | "PAYMENT_REVIEW"
  | "PAYMENT_PROCESSING"
  | "PAYMENT_SUCCESS"
  | "PAYMENT_FAILED";

export type CheckoutAction =
  | "none"
  | "hint-empty"
  | "focus-cart"
  | "focus-search"
  | "open-payment"
  | "close-payment"
  | "open-review"
  | "close-review"
  | "submit"
  | "reset"
  | "edit-entry";

/** Visible step (1-4) for the step indicator. */
export type CheckoutStep = 1 | 2 | 3 | 4;

export function checkoutStep(state: CheckoutState): CheckoutStep {
  switch (state) {
    case "CART_REVIEW":
      return 2;
    case "PAYMENT_METHOD":
      return 3;
    case "PAYMENT_REVIEW":
    case "PAYMENT_PROCESSING":
    case "PAYMENT_SUCCESS":
    case "PAYMENT_FAILED":
      return 4;
    default:
      return 1;
  }
}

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
  /**
   * Cashier Enter / Continue button: advance exactly one step.
   * canFinalize is page-computed (cart items, returns, or due to clear);
   * canAdvance lets the page block Step 3 -> 4 (e.g. invalid split)
   * without leaving the payment screen.
   */
  | { type: "ADVANCE"; canFinalize: boolean; canAdvance?: boolean }
  /**
   * Open the Step 4 review directly. Only legal from PAYMENT_METHOD, or
   * from PAYMENT_FAILED to retry after a failed submit. Kept for the
   * failed-payment retry path; normal flow uses ADVANCE step by step.
   */
  | { type: "OPEN_REVIEW"; canFinalize: boolean }
  /** Back one step (Back button / Esc). Never clears anything. */
  | { type: "STEP_BACK" }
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

/** States where the Step 3 payment screen is up. */
export function isPaymentState(state: CheckoutState): boolean {
  return state === "PAYMENT_METHOD";
}

export function isReviewState(state: CheckoutState): boolean {
  return state === "PAYMENT_REVIEW" || state === "PAYMENT_FAILED";
}

/** One step back, preserving everything. Shared by STEP_BACK/BACKSPACE/ESCAPE. */
function stepBack(state: CheckoutState): CheckoutTransition {
  switch (state) {
    case "PAYMENT_REVIEW":
    case "PAYMENT_FAILED":
      // Step 4 -> Step 3: payment screen again, method/amount untouched.
      return go("PAYMENT_METHOD", "close-review");
    case "PAYMENT_METHOD":
      // Step 3 -> Step 2: cart review, focus back on the cart lines.
      return go("CART_REVIEW", "close-payment");
    case "CART_REVIEW":
      // Step 2 -> Step 1: product entry, ready to scan more.
      return go("CART_READY", "focus-search");
    default:
      return stay(state);
  }
}

export function transition(state: CheckoutState, event: CheckoutEvent): CheckoutTransition {
  switch (event.type) {
    case "SEARCH_STARTED":
      // Typing a search never interrupts payment/review/an in-flight submit.
      if (
        state === "PAYMENT_METHOD" ||
        state === "PAYMENT_REVIEW" ||
        state === "PAYMENT_PROCESSING" ||
        state === "PAYMENT_SUCCESS"
      ) {
        return stay(state);
      }
      return go("PRODUCT_SEARCH");

    case "SEARCH_ENDED":
      if (state !== "PRODUCT_SEARCH" && state !== "PRODUCT_SELECTED") return stay(state);
      return go(event.hasCart ? "CART_READY" : "IDLE");

    case "PRODUCT_SELECTED":
      if (state === "PRODUCT_SEARCH" || state === "IDLE" || state === "CART_READY") {
        return go("PRODUCT_SELECTED");
      }
      return stay(state);

    case "PRODUCT_ADDED":
      // A scan/click during payment/review/processing must not disturb the
      // bill being paid; the page disables the scanner there anyway.
      if (
        state === "PAYMENT_METHOD" ||
        state === "PAYMENT_REVIEW" ||
        state === "PAYMENT_PROCESSING" ||
        state === "PAYMENT_SUCCESS"
      ) {
        return stay(state);
      }
      // Adding while reviewing the cart (Step 2) drops back to Step 1
      // product entry — the cashier is clearly still building the bill.
      return go("PRODUCT_SELECTED");

    case "CART_CHANGED":
      if (
        state === "PAYMENT_REVIEW" ||
        state === "PAYMENT_PROCESSING" ||
        state === "PAYMENT_SUCCESS"
      ) {
        return stay(state);
      }
      if (state === "PRODUCT_SEARCH") return stay(state); // still searching
      if (!event.hasItems) {
        // Bill emptied under the cashier: leave payment/cart-review steps.
        if (state === "PAYMENT_METHOD") return go("IDLE", "close-payment");
        return go("IDLE");
      }
      // Editing qty/discount in Step 2/3 keeps the cashier on that step.
      if (state === "CART_REVIEW" || state === "PAYMENT_METHOD") return stay(state);
      return go("CART_READY");

    case "CART_EMPTIED":
      if (state === "PAYMENT_PROCESSING" || state === "PAYMENT_SUCCESS") return stay(state);
      if (state === "PAYMENT_REVIEW" || state === "PAYMENT_FAILED") return go("IDLE", "close-review");
      if (state === "PAYMENT_METHOD") return go("IDLE", "close-payment");
      return go("IDLE");

    case "ADVANCE": {
      // Empty bill: Enter never opens payment/review — hint only.
      if (!event.canFinalize) {
        if (state === "PAYMENT_PROCESSING" || state === "PAYMENT_SUCCESS") return stay(state);
        return go(state, "hint-empty");
      }
      switch (state) {
        case "IDLE":
        case "PRODUCT_SELECTED":
        case "CART_READY":
          // Step 1 -> Step 2 cart review (return/due-only bills included:
          // canFinalize is the gate, cart lines may legitimately be empty).
          return go("CART_REVIEW", "focus-cart");
        case "CART_REVIEW":
          // Step 2 -> Step 3 payment method + amount.
          return go("PAYMENT_METHOD", "open-payment");
        case "PAYMENT_METHOD":
          // Step 3 -> Step 4 confirm review, unless the page blocks it
          // (invalid split etc.) — then stay and let the page show why.
          if (event.canAdvance === false) return stay(state);
          return go("PAYMENT_REVIEW", "open-review");
        case "PAYMENT_FAILED":
          // Retry after failure goes through review again, not straight
          // to submit.
          return go("PAYMENT_REVIEW", "open-review");
        default:
          // PRODUCT_SEARCH (Enter adds there), PAYMENT_REVIEW (Enter is
          // CONFIRM), PROCESSING/SUCCESS: ADVANCE means nothing.
          return stay(state);
      }
    }

    case "OPEN_REVIEW":
      if (!event.canFinalize) return go(state, "hint-empty");
      if (state === "PAYMENT_METHOD" || state === "PAYMENT_FAILED") {
        return go("PAYMENT_REVIEW", "open-review");
      }
      return stay(state);

    case "STEP_BACK":
      return stepBack(state);

    case "BACKSPACE": {
      if (state === "PAYMENT_REVIEW" || state === "PAYMENT_FAILED") {
        if (event.editable) return stay(state); // normal text editing
        if (event.reviewEntryActive) return go(state, "edit-entry");
        return stepBack(state);
      }
      if (state === "PAYMENT_METHOD") {
        // In the amount field Backspace edits digits; the page only sends
        // this when the field is empty or focus is outside inputs.
        if (event.editable) return stay(state);
        return stepBack(state);
      }
      if (state === "CART_REVIEW") {
        if (event.editable) return stay(state);
        return stepBack(state);
      }
      return stay(state);
    }

    case "CONFIRM":
      if (state !== "PAYMENT_REVIEW" || event.repeat) return stay(state);
      return go("PAYMENT_PROCESSING", "submit");

    case "SUBMIT_SUCCEEDED":
      if (state !== "PAYMENT_PROCESSING") return stay(state);
      return go("PAYMENT_SUCCESS", "reset");

    case "SUBMIT_FAILED":
      if (state !== "PAYMENT_PROCESSING") return stay(state);
      // Cart + review overlay stay; Enter re-opens review to retry,
      // Backspace steps back to payment. Nothing is cleared.
      return stay("PAYMENT_FAILED");

    case "PASSWORD_CANCELLED":
      // Cancelling the manager-password prompt returns to review so the
      // cashier can retry or step back — it never submits or clears.
      if (state === "PAYMENT_PROCESSING") return go("PAYMENT_REVIEW", "open-review");
      return stay(state);

    case "ESCAPE":
      if (
        state === "PAYMENT_REVIEW" ||
        state === "PAYMENT_FAILED" ||
        state === "PAYMENT_METHOD" ||
        state === "CART_REVIEW"
      ) {
        return stepBack(state);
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

/**
 * Map a raw key inside the review overlay to a machine event, or null when
 * the key is not a review control key. The page still owns digit entry,
 * method-switch keys (F2-F6) and editable-field handling; it passes the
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
