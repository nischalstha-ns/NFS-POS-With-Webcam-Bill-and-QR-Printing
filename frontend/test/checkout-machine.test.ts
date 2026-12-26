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

test("ADVANCE is step-wise: products -> cart -> payment -> confirm, never direct", () => {
  // Step 1 -> Step 2 cart review.
  for (const s0 of ["IDLE", "PRODUCT_SELECTED", "CART_READY"] as CheckoutState[]) {
    assert.deepEqual(t(s0, { type: "ADVANCE", canFinalize: true }), {
      state: "CART_REVIEW",
      action: "focus-cart",
    }, s0);
  }
  // Step 2 -> Step 3 payment method/amount.
  assert.deepEqual(t("CART_REVIEW", { type: "ADVANCE", canFinalize: true }), {
    state: "PAYMENT_METHOD",
    action: "open-payment",
  });
  // Step 3 -> Step 4 confirm review.
  assert.deepEqual(t("PAYMENT_METHOD", { type: "ADVANCE", canFinalize: true }), {
    state: "PAYMENT_REVIEW",
    action: "open-review",
  });
  // Page can block Step 3 -> 4 (invalid split): stay on payment.
  assert.deepEqual(t("PAYMENT_METHOD", { type: "ADVANCE", canFinalize: true, canAdvance: false }), {
    state: "PAYMENT_METHOD",
    action: "none",
  });
  // Enter in search adds (never advances); in review it is CONFIRM;
  // processing/success ignore ADVANCE.
  for (const s0 of ["PRODUCT_SEARCH", "PAYMENT_REVIEW", "PAYMENT_PROCESSING", "PAYMENT_SUCCESS"] as CheckoutState[]) {
    assert.equal(t(s0, { type: "ADVANCE", canFinalize: true }).state, s0, s0);
  }
  // Failed submit: ADVANCE re-opens review for retry, never submits.
  assert.deepEqual(t("PAYMENT_FAILED", { type: "ADVANCE", canFinalize: true }), {
    state: "PAYMENT_REVIEW",
    action: "open-review",
  });
});

test("empty-cart Enter only hints, never opens payment or review", () => {
  for (const s0 of ["IDLE", "PRODUCT_SELECTED", "CART_READY", "CART_REVIEW"] as CheckoutState[]) {
    assert.deepEqual(t(s0, { type: "ADVANCE", canFinalize: false }), {
      state: s0,
      action: "hint-empty",
    }, s0);
    assert.equal(t(s0, { type: "OPEN_REVIEW", canFinalize: false }).action, "hint-empty", s0);
  }
});

test("OPEN_REVIEW only from payment step or failed retry (no direct jump)", () => {
  assert.equal(t("PAYMENT_METHOD", { type: "OPEN_REVIEW", canFinalize: true }).state, "PAYMENT_REVIEW");
  assert.equal(t("PAYMENT_FAILED", { type: "OPEN_REVIEW", canFinalize: true }).state, "PAYMENT_REVIEW");
  for (const s0 of ["IDLE", "PRODUCT_SEARCH", "PRODUCT_SELECTED", "CART_READY", "CART_REVIEW", "PAYMENT_PROCESSING", "PAYMENT_REVIEW", "PAYMENT_SUCCESS"] as CheckoutState[]) {
    assert.equal(t(s0, { type: "OPEN_REVIEW", canFinalize: true }).action, "none", s0);
  }
});

test("STEP_BACK goes back exactly one step preserving the bill", () => {
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "STEP_BACK" }), { state: "PAYMENT_METHOD", action: "close-review" });
  assert.deepEqual(t("PAYMENT_FAILED", { type: "STEP_BACK" }), { state: "PAYMENT_METHOD", action: "close-review" });
  assert.deepEqual(t("PAYMENT_METHOD", { type: "STEP_BACK" }), { state: "CART_REVIEW", action: "close-payment" });
  assert.deepEqual(t("CART_REVIEW", { type: "STEP_BACK" }), { state: "CART_READY", action: "focus-search" });
  for (const s0 of ["IDLE", "PRODUCT_SEARCH", "CART_READY", "PAYMENT_PROCESSING"] as CheckoutState[]) {
    assert.deepEqual(t(s0, { type: "STEP_BACK" }), { state: s0, action: "none" }, s0);
  }
  // Full walk back: confirm -> payment -> cart -> products.
  let st: CheckoutState = "PAYMENT_REVIEW";
  st = t(st, { type: "STEP_BACK" }).state; assert.equal(st, "PAYMENT_METHOD");
  st = t(st, { type: "STEP_BACK" }).state; assert.equal(st, "CART_REVIEW");
  st = t(st, { type: "STEP_BACK" }).state; assert.equal(st, "CART_READY");
});

test("checkoutStep maps states to the 1-4 indicator", async () => {
  const { checkoutStep } = await import("../lib/checkoutMachine.ts");
  assert.equal(checkoutStep("IDLE"), 1);
  assert.equal(checkoutStep("PRODUCT_SEARCH"), 1);
  assert.equal(checkoutStep("CART_READY"), 1);
  assert.equal(checkoutStep("CART_REVIEW"), 2);
  assert.equal(checkoutStep("PAYMENT_METHOD"), 3);
  assert.equal(checkoutStep("PAYMENT_REVIEW"), 4);
  assert.equal(checkoutStep("PAYMENT_FAILED"), 4);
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
  for (const s of ["IDLE", "PRODUCT_SEARCH", "PRODUCT_SELECTED", "CART_READY", "CART_REVIEW", "PAYMENT_METHOD", "PAYMENT_PROCESSING", "PAYMENT_SUCCESS", "PAYMENT_FAILED"] as CheckoutState[]) {
    assert.equal(t(s, { type: "CONFIRM" }).action, "none", s);
  }
});

test("BACKSPACE steps back one step, never while editing, edits review entry first", () => {
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "BACKSPACE" }), {
    state: "PAYMENT_METHOD",
    action: "close-review",
  });
  assert.deepEqual(t("PAYMENT_METHOD", { type: "BACKSPACE" }), {
    state: "CART_REVIEW",
    action: "close-payment",
  });
  assert.deepEqual(t("PAYMENT_METHOD", { type: "BACKSPACE", editable: true }), {
    state: "PAYMENT_METHOD",
    action: "none",
  });
  assert.deepEqual(t("CART_REVIEW", { type: "BACKSPACE" }), {
    state: "CART_READY",
    action: "focus-search",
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
  // A scan during payment/review/processing does not disturb the bill.
  assert.equal(t("PAYMENT_METHOD", { type: "PRODUCT_ADDED" }).state, "PAYMENT_METHOD");
  assert.equal(t("PAYMENT_REVIEW", { type: "PRODUCT_ADDED" }).state, "PAYMENT_REVIEW");
  assert.equal(t("PAYMENT_PROCESSING", { type: "PRODUCT_ADDED" }).state, "PAYMENT_PROCESSING");
  assert.equal(t("PRODUCT_SELECTED", { type: "CART_CHANGED", hasItems: true }).state, "CART_READY");
  assert.equal(t("CART_READY", { type: "CART_CHANGED", hasItems: false }).state, "IDLE");
  assert.equal(t("PRODUCT_SEARCH", { type: "CART_CHANGED", hasItems: true }).state, "PRODUCT_SEARCH");
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "CART_EMPTIED" }), { state: "IDLE", action: "close-review" });
  assert.deepEqual(t("PAYMENT_METHOD", { type: "CART_EMPTIED" }), { state: "IDLE", action: "close-payment" });
  // Editing in Step 2/3 keeps the step; emptying leaves it.
  assert.equal(t("CART_REVIEW", { type: "CART_CHANGED", hasItems: true }).state, "CART_REVIEW");
  assert.equal(t("PAYMENT_METHOD", { type: "CART_CHANGED", hasItems: true }).state, "PAYMENT_METHOD");
  assert.deepEqual(t("PAYMENT_METHOD", { type: "CART_CHANGED", hasItems: false }), { state: "IDLE", action: "close-payment" });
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
  // Or step back out of the failed review to payment, cart preserved.
  assert.deepEqual(t("PAYMENT_FAILED", { type: "BACKSPACE" }), {
    state: "PAYMENT_METHOD",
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
  assert.deepEqual(t("PAYMENT_REVIEW", { type: "ESCAPE" }), { state: "PAYMENT_METHOD", action: "close-review" });
  assert.deepEqual(t("PAYMENT_METHOD", { type: "ESCAPE" }), { state: "CART_REVIEW", action: "close-payment" });
  assert.deepEqual(t("CART_REVIEW", { type: "ESCAPE" }), { state: "CART_READY", action: "focus-search" });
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

// Step-wise Enter workflow (audit 42), simulated through the real scan
// detector + state machine exactly as the POS page wires them: detector
// onScan adds, detector onManualEnter advances one step (or confirms in
// Step 4 review).
test("step-wise Enter workflow: scan adds, Enter cart -> payment -> confirm, Backspace back one step, final Enter submits once", () => {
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
      if (state === "PAYMENT_REVIEW") dispatch({ type: "CONFIRM" });
      else dispatch({ type: "ADVANCE", canFinalize: cartItems > 0 });
    },
  };
  const press = (key: string, time: number, extra = {}) =>
    routeKey(detector, { key, time, ...extra }, handlers);

  // 0. Empty cart Enter: hint only, never payment/review.
  press("Enter", 100);
  assert.equal(state, "IDLE");
  assert.equal(actions.at(-1), "hint-empty");
  assert.equal(submits, 0);

  // 1. Cashier focuses search (Step 1 products).
  dispatch({ type: "SEARCH_STARTED" });
  assert.equal(state, "PRODUCT_SEARCH");

  // 2. Scanner burst + Enter suffix: adds the item, never advances/submits.
  const code = "8901234567890";
  [...code].forEach((c, i) => press(c, 1000 + i * 8));
  assert.equal(press("Enter", 1000 + code.length * 8), true); // suffix swallowed
  assert.equal(cartItems, 1);
  assert.equal(state, "PRODUCT_SELECTED");
  assert.equal(submits, 0);

  // 3. Search clears after the add.
  dispatch({ type: "SEARCH_ENDED", hasCart: true });
  assert.equal(state, "CART_READY");

  // 4. Cashier Enter -> Step 2 cart review (NOT payment review directly).
  press("Enter", 5000);
  assert.equal(state, "CART_REVIEW");
  assert.equal(submits, 0);

  // 5. Enter -> Step 3 payment method/amount.
  press("Enter", 6000);
  assert.equal(state, "PAYMENT_METHOD");
  assert.equal(submits, 0);

  // 6. Backspace -> back one step to cart, everything preserved.
  dispatch({ type: "BACKSPACE" });
  assert.equal(state, "CART_REVIEW");
  assert.equal(cartItems, 1);

  // 7. Enter -> payment again, Enter -> Step 4 confirm review.
  press("Enter", 7000);
  assert.equal(state, "PAYMENT_METHOD");
  press("Enter", 8000);
  assert.equal(state, "PAYMENT_REVIEW");
  assert.equal(submits, 0);

  // 8. Held-Enter repeat inside review does not submit.
  dispatch({ type: "CONFIRM", repeat: true });
  assert.equal(state, "PAYMENT_REVIEW");
  assert.equal(submits, 0);

  // 9. Digits typed in review set cash received; Backspace edits them first.
  dispatch({ type: "BACKSPACE", reviewEntryActive: true });
  assert.equal(state, "PAYMENT_REVIEW");
  assert.equal(actions.at(-1), "edit-entry");

  // 10. Backspace -> back one step to payment, cart preserved.
  dispatch({ type: "BACKSPACE", editable: false, reviewEntryActive: false });
  assert.equal(state, "PAYMENT_METHOD");
  assert.equal(cartItems, 1);

  // 11. Enter -> confirm review again; final Enter submits exactly once.
  press("Enter", 10000);
  assert.equal(state, "PAYMENT_REVIEW");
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

  // 14. Back to IDLE Step 1; stray Enter there only hints, submits nothing.
  dispatch({ type: "RESET" });
  assert.equal(state, "IDLE");
  press("Enter", 13000);
  assert.equal(actions.at(-1), "hint-empty");
  assert.equal(submits, 1);
});
