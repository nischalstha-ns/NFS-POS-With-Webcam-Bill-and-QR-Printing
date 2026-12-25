import { test } from "node:test";
import assert from "node:assert/strict";
import {
  transition,
  decideReviewKey,
  INITIAL_CHECKOUT_STATE,
  type CheckoutEvent,
  type CheckoutState,
} from "../lib/checkoutMachine.ts";
import { ScanDetector, routeKey } from "../lib/scanDetector.ts";

const t = (s: CheckoutState, e: CheckoutEvent) => transition(s, e);

test("OPEN_REVIEW only when canFinalize and from a ready state", () => {
  assert.deepEqual(t("CART_READY", { type: "OPEN_REVIEW", canFinalize: true }), {
    state: "PAYMENT_REVIEW",
    action: "open-review",
  });
  assert.equal(t("PRODUCT_SELECTED", { type: "OPEN_REVIEW", canFinalize: true }).state, "PAYMENT_REVIEW");
  // IDLE with a return/due-only bill: canFinalize is the gate.
  assert.equal(t("IDLE", { type: "OPEN_REVIEW", canFinalize: true }).state, "PAYMENT_REVIEW");
  assert.equal(t("PAYMENT_FAILED", { type: "OPEN_REVIEW", canFinalize: true }).state, "PAYMENT_REVIEW");
  // Not finalizable, or Enter belongs to search / an in-flight submit.
  assert.deepEqual(t("CART_READY", { type: "OPEN_REVIEW", canFinalize: false }), {
    state: "CART_READY",
    action: "none",
  });
  assert.equal(t("PRODUCT_SEARCH", { type: "OPEN_REVIEW", canFinalize: true }).action, "none");
  assert.equal(t("PAYMENT_PROCESSING", { type: "OPEN_REVIEW", canFinalize: true }).action, "none");
  assert.equal(t("PAYMENT_REVIEW", { type: "OPEN_REVIEW", canFinalize: true }).action, "none");
  assert.equal(t("PAYMENT_SUCCESS", { type: "OPEN_REVIEW", canFinalize: true }).action, "none");
});

test("CONFIRM submits only from PAYMENT_REVIEW and never on repeat", () => {
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "CONFIRM" }), {
    state: "PAYMENT_PROCESSING",
    action: "submit",
  });
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "CONFIRM", repeat: true }), {
    state: "PAYMENT_REVIEW",
    action: "none",
  });
  for (const s of ["IDLE", "PRODUCT_SEARCH", "PRODUCT_SELECTED", "CART_READY", "PAYMENT_PROCESSING", "PAYMENT_SUCCESS", "PAYMENT_FAILED"] as CheckoutState[]) {
    assert.equal(t(s, { type: "CONFIRM" }).action, "none", s);
  }
});

test("BACKSPACE closes review only from review, never while editing, edits review entry first", () => {
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "BACKSPACE" }), {
    state: "CART_READY",
    action: "close-review",
  });
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "BACKSPACE", editable: true }), {
    state: "PAYMENT_REVIEW",
    action: "none",
  });
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "BACKSPACE", reviewEntryActive: true }), {
    state: "PAYMENT_REVIEW",
    action: "edit-entry",
  });
  // Editable wins over entry editing: a focused field handles its own key.
  assert.equal(
    t("PAYMENT_REVIEW", { type: "BACKSPACE", editable: true, reviewEntryActive: true }).action,
    "none"
  );
  for (const s of ["IDLE", "PRODUCT_SEARCH", "CART_READY", "PAYMENT_PROCESSING"] as CheckoutState[]) {
    assert.deepEqual(t(s, { type: "BACKSPACE" }), { state: s, action: "none" }, s);
  }
});

test("search / add / cart lifecycle", () => {
  assert.equal(t("IDLE", { type: "SEARCH_STARTED" }).state, "PRODUCT_SEARCH");
  assert.equal(t("PAYMENT_REVIEW", { type: "SEARCH_STARTED" }).state, "PAYMENT_REVIEW");
  assert.equal(t("PRODUCT_SEARCH", { type: "SEARCH_ENDED", hasCart: true }).state, "CART_READY");
  assert.equal(t("PRODUCT_SEARCH", { type: "SEARCH_ENDED", hasCart: false }).state, "IDLE");
  assert.equal(t("PRODUCT_SEARCH", { type: "PRODUCT_SELECTED" }).state, "PRODUCT_SELECTED");
  assert.equal(t("PRODUCT_SEARCH", { type: "PRODUCT_ADDED" }).state, "PRODUCT_SELECTED");
  // A scan during review/processing does not disturb the bill being paid.
  assert.equal(t("PAYMENT_REVIEW", { type: "PRODUCT_ADDED" }).state, "PAYMENT_REVIEW");
  assert.equal(t("PAYMENT_PROCESSING", { type: "PRODUCT_ADDED" }).state, "PAYMENT_PROCESSING");
  assert.equal(t("PRODUCT_SELECTED", { type: "CART_CHANGED", hasItems: true }).state, "CART_READY");
  assert.equal(t("CART_READY", { type: "CART_CHANGED", hasItems: false }).state, "IDLE");
  assert.equal(t("PRODUCT_SEARCH", { type: "CART_CHANGED", hasItems: true }).state, "PRODUCT_SEARCH");
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "CART_EMPTIED" }), { state: "IDLE", action: "close-review" });
});

test("submit success resets, failure keeps cart for retry through review", () => {
  assert.deepEqual(t("PAYMENT_PROCESSING", { type: "SUBMIT_SUCCEEDED" }), {
    state: "PAYMENT_SUCCESS",
    action: "reset",
  });
  assert.deepEqual(t("PAYMENT_SUCCESS", { type: "RESET" }), { state: "IDLE", action: "reset" });
  assert.deepEqual(t("PAYMENT_PROCESSING", { type: "SUBMIT_FAILED" }), {
    state: "PAYMENT_FAILED",
    action: "none",
  });
  // Retry: re-open review, then CONFIRM submits again.
  const reopened = t("PAYMENT_FAILED", { type: "OPEN_REVIEW", canFinalize: true });
  assert.equal(reopened.state, "PAYMENT_REVIEW");
  assert.equal(t(reopened.state, { type: "CONFIRM" }).action, "submit");
  // Or back out of the failed review without losing the cart state.
  assert.deepEqual(t("PAYMENT_FAILED", { type: "BACKSPACE" }), {
    state: "CART_READY",
    action: "close-review",
  });
  // Stray submit results outside processing are ignored.
  assert.equal(t("CART_READY", { type: "SUBMIT_SUCCEEDED" }).action, "none");
  assert.equal(t("CART_READY", { type: "SUBMIT_FAILED" }).state, "CART_READY");
});

test("password cancel returns to review; escape and reset rules", () => {
  assert.deepEqual(t("PAYMENT_PROCESSING", { type: "PASSWORD_CANCELLED" }), {
    state: "PAYMENT_REVIEW",
    action: "open-review",
  });
  assert.equal(t("PAYMENT_REVIEW", { type: "PASSWORD_CANCELLED" }).state, "PAYMENT_REVIEW");
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "ESCAPE" }), { state: "CART_READY", action: "close-review" });
  assert.equal(t("PRODUCT_SEARCH", { type: "ESCAPE", hasCart: true }).state, "CART_READY");
  assert.equal(t("PRODUCT_SEARCH", { type: "ESCAPE", hasCart: false }).state, "IDLE");
  assert.equal(t("PRODUCT_SELECTED", { type: "ESCAPE" }).state, "CART_READY");
  assert.deepEqual(t("CART_READY", { type: "RESET" }), { state: "IDLE", action: "reset" });
  // Never reset under an in-flight submit.
  assert.deepEqual(t("PAYMENT_PROCESSING", { type: "RESET" }), {
    state: "PAYMENT_PROCESSING",
    action: "none",
  });
});

test("decideReviewKey maps only review control keys", () => {
  assert.deepEqual(decideReviewKey("Enter"), { type: "CONFIRM", repeat: false });
  assert.deepEqual(decideReviewKey("Enter", { repeat: true }), { type: "CONFIRM", repeat: true });
  assert.deepEqual(decideReviewKey("Backspace", { reviewEntryActive: true }), {
    type: "BACKSPACE",
    editable: false,
    reviewEntryActive: true,
  });
  assert.deepEqual(decideReviewKey("Escape"), { type: "ESCAPE" });
  assert.equal(decideReviewKey("5"), null);
  assert.equal(decideReviewKey("F2"), null);
});

// The 14-step Enter workflow (audit 30/33), simulated through the real scan
// detector + state machine exactly as the POS page wires them: detector
// onScan adds, detector onManualEnter opens review (or confirms inside it).
test("14-step Enter workflow: scan adds, Enter reviews, Backspace preserves, final Enter submits once", () => {
  const detector = new ScanDetector();
  let state: CheckoutState = INITIAL_CHECKOUT_STATE;
  let cartItems = 0;
  let submits = 0;
  const actions: string[] = [];

  const dispatch = (e: CheckoutEvent) => {
    const r = transition(state, e);
    state = r.state;
    actions.push(r.action);
    if (r.action === "submit") submits++;
    if (r.action === "reset") cartItems = 0;
    return r;
  };
  const handlers = {
    onScan: () => {
      cartItems++;
      dispatch({ type: "PRODUCT_ADDED" });
    },
    onManualEnter: () => {
      // Page wiring: manual Enter opens review, or confirms inside review.
      if (state === "PAYMENT_REVIEW") dispatch({ type: "CONFIRM" });
      else dispatch({ type: "OPEN_REVIEW", canFinalize: cartItems > 0 });
    },
  };
  const press = (key: string, time: number, extra = {}) =>
    routeKey(detector, { key, time, ...extra }, handlers);

  // 1. Cashier focuses search.
  dispatch({ type: "SEARCH_STARTED" });
  assert.equal(state, "PRODUCT_SEARCH");

  // 2. Scanner burst + Enter suffix: adds the item, never opens/submits.
  const code = "8901234567890";
  [...code].forEach((c, i) => press(c, 1000 + i * 8));
  assert.equal(press("Enter", 1000 + code.length * 8), true); // suffix swallowed
  assert.equal(cartItems, 1);
  assert.equal(state, "PRODUCT_SELECTED");
  assert.equal(submits, 0);

  // 3. Search clears after the add; cart is ready.
  dispatch({ type: "SEARCH_ENDED", hasCart: true });
  assert.equal(state, "CART_READY");

  // 4. Deliberate cashier Enter (well after the scan) opens payment review.
  press("Enter", 5000);
  assert.equal(state, "PAYMENT_REVIEW");
  assert.equal(submits, 0);

  // 5. Held-Enter repeat inside review does not submit.
  dispatch({ type: "CONFIRM", repeat: true });
  assert.equal(state, "PAYMENT_REVIEW");
  assert.equal(submits, 0);

  // 6. Backspace cancels review; cart is preserved untouched.
  dispatch({ type: "BACKSPACE", editable: false, reviewEntryActive: false });
  assert.equal(state, "CART_READY");
  assert.equal(cartItems, 1);

  // 7. Backspace outside review does nothing (cannot delete the bill).
  dispatch({ type: "BACKSPACE" });
  assert.equal(state, "CART_READY");
  assert.equal(cartItems, 1);

  // 8. Cashier Enter re-opens review.
  press("Enter", 8000);
  assert.equal(state, "PAYMENT_REVIEW");

  // 9. Digits typed in review set cash received; Backspace edits them first.
  dispatch({ type: "BACKSPACE", reviewEntryActive: true });
  assert.equal(state, "PAYMENT_REVIEW");
  assert.equal(actions.at(-1), "edit-entry");

  // 10. Backspace while a field is editable is plain text editing.
  dispatch({ type: "BACKSPACE", editable: true });
  assert.equal(state, "PAYMENT_REVIEW");
  assert.equal(actions.at(-1), "none");

  // 11. Final Enter submits exactly once.
  press("Enter", 11000);
  assert.equal(state, "PAYMENT_PROCESSING");
  assert.equal(submits, 1);

  // 12. Repeat / extra Enters during processing cannot submit again.
  dispatch({ type: "CONFIRM", repeat: true });
  dispatch({ type: "CONFIRM" });
  press("Enter", 11500);
  assert.equal(submits, 1);
  assert.equal(state, "PAYMENT_PROCESSING");

  // 13. Success clears the bill (reset action) for the next customer.
  dispatch({ type: "SUBMIT_SUCCEEDED" });
  assert.equal(state, "PAYMENT_SUCCESS");
  assert.equal(cartItems, 0);

  // 14. Back to IDLE; a stray Enter there submits nothing.
  dispatch({ type: "RESET" });
  assert.equal(state, "IDLE");
  dispatch({ type: "CONFIRM" });
  assert.equal(submits, 1);
});
