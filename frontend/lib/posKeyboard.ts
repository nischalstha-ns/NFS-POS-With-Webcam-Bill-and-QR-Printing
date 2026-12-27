// Pure keyboard-navigation logic for the POS page (no DOM, no React) so the
// arrow/Enter/Esc rules can be unit-tested (see test/pos-keyboard.test.ts).
// The page owns focus, scrolling and side effects; this module only decides
// *where* the highlight/focus goes and *what* a key means in each zone:
//
//   search combobox — ↑/↓ move the highlighted result (wrapping, skipping
//     out-of-stock rows), Enter adds the highlighted result, Esc closes the
//     dropdown first (a second Esc clears the query). Enter with nothing
//     highlighted (empty query, suggestions merely showing) advances one
//     checkout step (audit 42) instead of adding an unchosen suggestion.
//   cart lines — ↑/↓ move between lines, +/− (and ←/→ outside text fields)
//     adjust quantity, Delete removes the line, Enter advances one checkout step,
//     Esc returns focus to search. Text editing is never hijacked: inside a
//     qty/discount input, ←/→/Delete/+/− keep their editing meaning and only
//     ↑/↓ (line move) and Enter (advance) are claimed.

export type DisabledFlags = readonly boolean[] | undefined;

const isDisabled = (disabled: DisabledFlags, index: number): boolean => !!disabled?.[index];

/** First enabled index, or -1 when there is nothing selectable. */
export function firstEnabledIndex(count: number, disabled?: DisabledFlags): number {
  for (let i = 0; i < count; i++) if (!isDisabled(disabled, i)) return i;
  return -1;
}

/** Last enabled index, or -1 when there is nothing selectable. */
export function lastEnabledIndex(count: number, disabled?: DisabledFlags): number {
  for (let i = count - 1; i >= 0; i--) if (!isDisabled(disabled, i)) return i;
  return -1;
}

/**
 * Move a highlight by `delta` (usually ±1), wrapping around both ends and
 * skipping disabled entries. From "no highlight" (-1 or out of range),
 * moving down lands on the first enabled entry and moving up on the last —
 * so the first arrow press always shows a highlight. Returns -1 only when
 * there is nothing selectable at all.
 */
export function nextHighlight(
  current: number,
  delta: number,
  count: number,
  disabled?: DisabledFlags
): number {
  if (count <= 0 || delta === 0) return clampHighlight(current, count, disabled);
  if (firstEnabledIndex(count, disabled) === -1) return -1;
  if (current < 0 || current >= count) {
    return delta > 0 ? firstEnabledIndex(count, disabled) : lastEnabledIndex(count, disabled);
  }
  const step = delta > 0 ? 1 : -1;
  let index = current;
  // At most `count` steps: a full wrap lands back on an enabled entry
  // because at least one exists (checked above).
  for (let hops = 0; hops < count; hops++) {
    index = (index + step + count) % count;
    if (!isDisabled(disabled, index)) return index;
  }
  return -1;
}

/**
 * Keep a highlight valid after the result list changes underneath it
 * (debounced fetch landing, list shrinking, highlighted row going out of
 * stock). -1 ("nothing chosen yet") is preserved — suggestions showing with
 * no highlight is a deliberate state, so Enter can mean "advance" there.
 * An out-of-range index clamps to the nearest end; a disabled index moves
 * forward to the next enabled entry (wrapping).
 */
export function clampHighlight(current: number, count: number, disabled?: DisabledFlags): number {
  if (count <= 0) return -1;
  if (current < 0) return -1;
  const clamped = Math.min(current, count - 1);
  if (!isDisabled(disabled, clamped)) return clamped;
  return nextHighlight(clamped, 1, count, disabled);
}

/** Cart-line focus move: same wrap rule, no disabled lines. */
export function nextCartIndex(current: number, delta: number, count: number): number {
  return nextHighlight(current, delta, count);
}

/** Index to focus after the line at `removedIndex` is deleted. */
export function focusIndexAfterRemoval(removedIndex: number, remainingCount: number): number {
  if (remainingCount <= 0) return -1; // caller focuses search instead
  return Math.min(Math.max(removedIndex, 0), remainingCount - 1);
}

/** Deleting a multi-unit line by keyboard asks first; a single unit just goes (with a toast). */
export const shouldConfirmRemove = (quantity: number): boolean => quantity > 1;

/** Keyboard quantity step: whole units normally, 0.1 for weighed/measured goods. */
// Quantity arrows/+/- always move by whole units (1, 2, 3…) per owner
// request; fractional amounts can still be typed directly.
export const qtyStep = (_fractional: boolean): number => 1;

export type SearchKeyAction =
  | "highlight-next"
  | "highlight-prev"
  | "highlight-first"
  | "highlight-last"
  | "add-highlighted"
  | "advance"
  | "close-dropdown"
  | "clear-query"
  | "none";

export interface SearchKeyContext {
  /** Dropdown popup is open. */
  open: boolean;
  /** A result is currently highlighted (valid, enabled index). */
  hasHighlight: boolean;
  /** The cashier has typed a query (vs. empty-query suggestions). */
  hasQuery: boolean;
}

/**
 * What a key means in the product-search combobox. Enter integrity is the
 * point: it adds *only* a highlighted result while the dropdown is open;
 * with the dropdown closed (Esc) or nothing highlighted it advances one
 * checkout step; with a typed query but no highlight yet (results loading /
 * no match) it does nothing rather than guessing.
 */
export function decideSearchKey(key: string, ctx: SearchKeyContext): SearchKeyAction {
  switch (key) {
    case "ArrowDown":
      return "highlight-next"; // also reopens a closed dropdown (page handles)
    case "ArrowUp":
      return "highlight-prev";
    case "Home":
      return ctx.open ? "highlight-first" : "none";
    case "End":
      return ctx.open ? "highlight-last" : "none";
    case "Enter":
      if (ctx.open && ctx.hasHighlight) return "add-highlighted";
      if (ctx.open && ctx.hasQuery) return "none"; // still searching / no match
      return "advance";
    case "Escape":
      if (ctx.open) return "close-dropdown";
      return ctx.hasQuery ? "clear-query" : "none";
    default:
      return "none";
  }
}

export type CartKeyAction =
  | "prev-line"
  | "next-line"
  | "first-line"
  | "last-line"
  | "qty-inc"
  | "qty-dec"
  | "remove-line"
  | "advance"
  | "focus-search"
  | "none";

export interface CartKeyContext {
  /** Focus is in a text/number input inside the line (qty, discount…). */
  editable: boolean;
  /** Focus is on a button inside the line (+/−, trash, edit-units…). */
  onButton: boolean;
}

/**
 * What a key means while focus is on a cart line (the row itself or a
 * control inside it). Buttons keep native Enter/Space activation; text
 * fields keep caret editing (←/→, Delete, +/− typing).
 */
export function decideCartKey(key: string, ctx: CartKeyContext): CartKeyAction {
  switch (key) {
    case "ArrowDown":
      return "next-line";
    case "ArrowUp":
      return "prev-line";
    case "Home":
      return ctx.editable ? "none" : "first-line";
    case "End":
      return ctx.editable ? "none" : "last-line";
    case "ArrowRight":
      return ctx.editable ? "none" : "qty-inc";
    case "ArrowLeft":
      return ctx.editable ? "none" : "qty-dec";
    case "+":
    case "=": // unshifted + on most layouts
      return ctx.editable ? "none" : "qty-inc";
    case "-":
    case "_":
      return ctx.editable ? "none" : "qty-dec";
    case "Delete":
      return ctx.editable ? "none" : "remove-line";
    case "Enter":
      // On a button, Enter activates that button (native) — never advance.
      return ctx.onButton ? "none" : "advance";
    case "Escape":
      return "focus-search";
    default:
      return "none";
  }
}
