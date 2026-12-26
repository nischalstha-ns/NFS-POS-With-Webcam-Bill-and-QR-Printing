import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  clampHighlight,
  decideCartKey,
  decideSearchKey,
  firstEnabledIndex,
  focusIndexAfterRemoval,
  lastEnabledIndex,
  nextCartIndex,
  nextHighlight,
  qtyStep,
  shouldConfirmRemove,
} from "../lib/posKeyboard.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

// ---------- search highlight movement ----------

test("ArrowDown/ArrowUp move the highlight one step", () => {
  assert.equal(nextHighlight(0, 1, 5), 1);
  assert.equal(nextHighlight(3, -1, 5), 2);
});

test("highlight wraps at both ends instead of sticking", () => {
  assert.equal(nextHighlight(4, 1, 5), 0);
  assert.equal(nextHighlight(0, -1, 5), 4);
});

test("first arrow press from no highlight lands on an end", () => {
  assert.equal(nextHighlight(-1, 1, 5), 0);
  assert.equal(nextHighlight(-1, -1, 5), 4);
  assert.equal(nextHighlight(99, 1, 5), 0); // stale index from a shrunk list
});

test("highlight skips disabled (out-of-stock) results, including across the wrap", () => {
  const disabled = [false, true, false, true, false];
  assert.equal(nextHighlight(0, 1, 5, disabled), 2);
  assert.equal(nextHighlight(2, 1, 5, disabled), 4);
  assert.equal(nextHighlight(4, 1, 5, disabled), 0);
  assert.equal(nextHighlight(0, -1, 5, disabled), 4);
  assert.equal(nextHighlight(-1, 1, 5, [true, false]), 1);
  assert.equal(nextHighlight(-1, -1, 5, [false, false, false, false, true]), 3);
});

test("no selectable result means no highlight", () => {
  assert.equal(nextHighlight(0, 1, 0), -1);
  assert.equal(nextHighlight(-1, 1, 3, [true, true, true]), -1);
  assert.equal(firstEnabledIndex(0), -1);
  assert.equal(lastEnabledIndex(2, [true, true]), -1);
});

test("clampHighlight keeps the highlight valid when results change", () => {
  assert.equal(clampHighlight(-1, 5), -1); // "nothing chosen" is preserved
  assert.equal(clampHighlight(2, 5), 2);
  assert.equal(clampHighlight(9, 5), 4); // list shrank under the highlight
  assert.equal(clampHighlight(1, 5, [false, true, false, false, false]), 2); // went out of stock
  assert.equal(clampHighlight(4, 5, [false, false, false, false, true]), 0); // wraps forward
  assert.equal(clampHighlight(0, 0), -1);
});

// ---------- search Enter / Esc paths ----------

test("search Enter adds only a highlighted result while open", () => {
  assert.equal(
    decideSearchKey("Enter", { open: true, hasHighlight: true, hasQuery: true }),
    "add-highlighted"
  );
  // Highlighted suggestion (empty query, arrowed to it) also adds.
  assert.equal(
    decideSearchKey("Enter", { open: true, hasHighlight: true, hasQuery: false }),
    "add-highlighted"
  );
});

test("search Enter never guesses and never checks out mid-search", () => {
  // Typed query, results still loading / no match: do nothing.
  assert.equal(decideSearchKey("Enter", { open: true, hasHighlight: false, hasQuery: true }), "none");
  // Empty query, suggestions showing, nothing chosen: review, not a random add.
  assert.equal(
    decideSearchKey("Enter", { open: true, hasHighlight: false, hasQuery: false }),
    "open-review"
  );
  // Dropdown closed with Esc: Enter is the cashier's review key.
  assert.equal(
    decideSearchKey("Enter", { open: false, hasHighlight: false, hasQuery: true }),
    "open-review"
  );
});

test("search Esc closes first, then clears", () => {
  assert.equal(
    decideSearchKey("Escape", { open: true, hasHighlight: true, hasQuery: true }),
    "close-dropdown"
  );
  assert.equal(
    decideSearchKey("Escape", { open: false, hasHighlight: false, hasQuery: true }),
    "clear-query"
  );
  assert.equal(
    decideSearchKey("Escape", { open: false, hasHighlight: false, hasQuery: false }),
    "none"
  );
});

test("search arrows work open or closed (closed reopens), Home/End need the popup", () => {
  const closed = { open: false, hasHighlight: false, hasQuery: false };
  assert.equal(decideSearchKey("ArrowDown", closed), "highlight-next");
  assert.equal(decideSearchKey("ArrowUp", closed), "highlight-prev");
  assert.equal(decideSearchKey("Home", closed), "none");
  const open = { open: true, hasHighlight: true, hasQuery: true };
  assert.equal(decideSearchKey("Home", open), "highlight-first");
  assert.equal(decideSearchKey("End", open), "highlight-last");
  assert.equal(decideSearchKey("a", open), "none");
});

// ---------- cart keyboard ----------

test("cart ArrowUp/Down move between lines with wrap", () => {
  assert.equal(nextCartIndex(0, 1, 3), 1);
  assert.equal(nextCartIndex(2, 1, 3), 0);
  assert.equal(nextCartIndex(0, -1, 3), 2);
  assert.equal(nextCartIndex(0, 1, 1), 0);
  assert.equal(nextCartIndex(0, 1, 0), -1);
});

test("cart keys on the row: qty, remove, review, back to search", () => {
  const row = { editable: false, onButton: false };
  assert.equal(decideCartKey("ArrowDown", row), "next-line");
  assert.equal(decideCartKey("ArrowUp", row), "prev-line");
  assert.equal(decideCartKey("+", row), "qty-inc");
  assert.equal(decideCartKey("=", row), "qty-inc");
  assert.equal(decideCartKey("-", row), "qty-dec");
  assert.equal(decideCartKey("ArrowRight", row), "qty-inc");
  assert.equal(decideCartKey("ArrowLeft", row), "qty-dec");
  assert.equal(decideCartKey("Delete", row), "remove-line");
  assert.equal(decideCartKey("Enter", row), "open-review");
  assert.equal(decideCartKey("Escape", row), "focus-search");
  assert.equal(decideCartKey("Home", row), "first-line");
  assert.equal(decideCartKey("End", row), "last-line");
});

test("cart text editing is not hijacked inside qty/discount inputs", () => {
  const input = { editable: true, onButton: false };
  assert.equal(decideCartKey("ArrowLeft", input), "none"); // caret
  assert.equal(decideCartKey("ArrowRight", input), "none");
  assert.equal(decideCartKey("Delete", input), "none"); // delete a character
  assert.equal(decideCartKey("+", input), "none");
  assert.equal(decideCartKey("-", input), "none");
  assert.equal(decideCartKey("Home", input), "none");
  // …but line movement and review still work from the input.
  assert.equal(decideCartKey("ArrowDown", input), "next-line");
  assert.equal(decideCartKey("ArrowUp", input), "prev-line");
  assert.equal(decideCartKey("Enter", input), "open-review");
});

test("Enter on a cart button activates the button, not payment review", () => {
  assert.equal(decideCartKey("Enter", { editable: false, onButton: true }), "none");
  assert.equal(decideCartKey("+", { editable: false, onButton: true }), "qty-inc");
  assert.equal(decideCartKey("Delete", { editable: false, onButton: true }), "remove-line");
});

test("removal focus + confirm + step rules", () => {
  assert.equal(focusIndexAfterRemoval(1, 3), 1); // next line slides into place
  assert.equal(focusIndexAfterRemoval(2, 2), 1); // removed the last line
  assert.equal(focusIndexAfterRemoval(0, 0), -1); // cart empty -> search
  assert.equal(shouldConfirmRemove(1), false);
  assert.equal(shouldConfirmRemove(2), true);
  assert.equal(shouldConfirmRemove(0.5), false);
  assert.equal(qtyStep(false), 1);
  assert.equal(qtyStep(true), 0.1);
});

// ---------- page wiring guards (the arrow-failure root causes) ----------

test("POS search is a real combobox: activedescendant, scroll-into-view, no hover steal", () => {
  const page = read("app/(app)/pos/page.tsx");
  assert.match(page, /aria-activedescendant/);
  assert.match(page, /aria-expanded=\{searchOpen/);
  assert.match(page, /scrollIntoView\(\{ block: "nearest" \}\)/);
  // Hover must follow actual mouse movement, not mouseenter: a results
  // re-render under a stationary cursor used to steal the highlight.
  assert.match(page, /onMouseMove=\{\(\) => setHighlight\(idx\)\}/);
  assert.doesNotMatch(page, /onMouseEnter=\{\(\) => setHighlight/);
  // Options stay out of the tab order; focus remains in the input.
  assert.match(page, /tabIndex=\{-1\}/);
  // Shortcut help + cart keyboard are wired and translated.
  assert.match(page, /pos\.keyboardHint/);
  assert.match(page, /decideCartKey/);
  assert.match(page, /decideSearchKey/);
});

test("keyboard hint keys exist in en/es/ne with parity", () => {
  const keysOf = (rel: string) =>
    new Set([...read(rel).matchAll(/"([^"]+)":/g)].map((m) => m[1]));
  const en = keysOf("lib/locales/en.ts");
  for (const rel of ["lib/locales/es.ts", "lib/locales/ne.ts"]) {
    assert.deepEqual([...keysOf(rel)].sort(), [...en].sort(), rel);
  }
  for (const key of ["pos.keyboardHint", "pos.cartLineAria", "pos.removedFromCart", "pos.removeConfirm"]) {
    assert.ok(en.has(key), key);
  }
});
