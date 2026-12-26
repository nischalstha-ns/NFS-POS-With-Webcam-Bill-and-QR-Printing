// Pure keyboard logic shared by every section (no DOM, no React) so the
// rules can be unit-tested (see test/keyboard.test.ts). DOM wiring lives in
// hooks/useKeyboard.ts; POS-specific zones keep their own logic in
// lib/posKeyboard.ts and are deliberately not routed through here.
//
// Global contract:
//   - Single-key shortcuts ("?", Alt+digit) never fire while the user is
//     typing in a field, composing IME text, or a modal owns the keyboard.
//     Defined exceptions: Ctrl/Cmd+K (search) and Escape (close).
//   - Enter in a form advances to the next field and submits from the last
//     one; textarea keeps Enter for newlines, buttons/links/checkboxes keep
//     native activation, an open dropdown keeps Enter for selection.
//   - Lists/tables/menus/tabs move with arrows (wrapping), Home/End jump,
//     PageUp/PageDown jump by a page in long row lists.

export interface TargetDescriptor {
  tagName?: string;
  /** input type, when tagName is INPUT. */
  type?: string;
  isContentEditable?: boolean;
  role?: string;
}

const TEXT_INPUT_TYPES = new Set([
  "text", "search", "email", "password", "tel", "url", "number",
  "date", "month", "week", "time", "datetime-local",
]);

/** True when keystrokes are text entry (so single-key shortcuts must not fire). */
export function isTypingTarget(target: TargetDescriptor | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return TEXT_INPUT_TYPES.has((target.type ?? "text").toLowerCase());
  return target.role === "textbox" || target.role === "combobox" || target.role === "searchbox";
}

export interface ShortcutEvent {
  key: string;
  /** Physical key code — Alt+digit / Ctrl+K must work on layouts where
   *  Option+1 types "¡" or K is not on the K key. */
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
}

export type GlobalShortcut =
  | { action: "search" }
  | { action: "help" }
  | { action: "nav"; index: number }
  | { action: "none" };

/**
 * Decide a global shortcut. `modalOpen` suppresses everything except the
 * defined Ctrl/Cmd+K exception being already handled by the caller — a
 * dialog owns the keyboard, so "?" / Alt+digit must not act behind it.
 * Ctrl/Cmd+K is the one shortcut allowed while typing (it is how a cashier
 * leaves a field for search); Alt+digit and "?" are not.
 */
export function decideGlobalShortcut(
  event: ShortcutEvent,
  ctx: { typing: boolean; modalOpen: boolean }
): GlobalShortcut {
  if (event.isComposing || event.repeat) return { action: "none" };
  const mod = !!event.ctrlKey || !!event.metaKey;
  if (mod && !event.altKey && (event.key.toLowerCase() === "k" || event.code === "KeyK")) {
    return ctx.modalOpen ? { action: "none" } : { action: "search" };
  }
  if (ctx.typing || ctx.modalOpen) return { action: "none" };
  if (event.key === "?" && !mod && !event.altKey) return { action: "help" };
  const digit = /^[1-9]$/.test(event.key) ? event.key : /^Digit([1-9])$/.exec(event.code ?? "")?.[1];
  if (event.altKey && !mod && digit) {
    return { action: "nav", index: Number(digit) - 1 };
  }
  return { action: "none" };
}

/** Wrap-around index move; from "none" (-1) down lands first, up lands last. */
export function moveIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return delta >= 0 ? 0 : count - 1;
  return (((current + delta) % count) + count) % count;
}

export type RovingAction =
  | { type: "move"; index: number }
  | { type: "first" }
  | { type: "last" }
  | { type: "open" }
  | { type: "toggle" }
  | { type: "none" };

export interface RovingContext {
  count: number;
  current: number;
  /** vertical: ↑/↓ · horizontal: ←/→ · grid: all four move by one. */
  orientation: "vertical" | "horizontal" | "grid";
  /** Focus is on the row/item itself (not a control inside it). */
  onItem: boolean;
  /** Focus is in a text-editing control inside the item. */
  editable: boolean;
  /** The item has a primary action Enter should trigger. */
  hasOpenAction: boolean;
  /** The item has a checkbox Space should toggle. */
  hasCheckbox: boolean;
  pageSize?: number;
}

/**
 * What a key means inside a roving list/table/menu/tablist. Editing
 * controls keep their keys (arrows move the caret / step a number);
 * buttons and links inside a row keep native Enter/Space, so "open" and
 * "toggle" only fire from the row itself.
 */
export function decideRovingKey(key: string, ctx: RovingContext): RovingAction {
  if (ctx.count <= 0 || ctx.editable) return { type: "none" };
  const page = ctx.pageSize ?? 10;
  const vertical = ctx.orientation !== "horizontal";
  const horizontal = ctx.orientation !== "vertical";
  switch (key) {
    case "ArrowDown":
      return vertical ? { type: "move", index: moveIndex(ctx.current, 1, ctx.count) } : { type: "none" };
    case "ArrowUp":
      return vertical ? { type: "move", index: moveIndex(ctx.current, -1, ctx.count) } : { type: "none" };
    case "ArrowRight":
      return horizontal ? { type: "move", index: moveIndex(ctx.current, 1, ctx.count) } : { type: "none" };
    case "ArrowLeft":
      return horizontal ? { type: "move", index: moveIndex(ctx.current, -1, ctx.count) } : { type: "none" };
    case "Home":
      return { type: "first" };
    case "End":
      return { type: "last" };
    case "PageDown":
      return vertical ? { type: "move", index: Math.min(ctx.count - 1, Math.max(0, ctx.current) + page) } : { type: "none" };
    case "PageUp":
      return vertical ? { type: "move", index: Math.max(0, (ctx.current < 0 ? 0 : ctx.current) - page) } : { type: "none" };
    case "Enter":
      return ctx.onItem && ctx.hasOpenAction ? { type: "open" } : { type: "none" };
    case " ":
      return ctx.onItem && ctx.hasCheckbox ? { type: "toggle" } : { type: "none" };
    default:
      return { type: "none" };
  }
}

export type EnterAdvanceAction = "advance" | "submit" | "native" | "prevent";

export interface EnterAdvanceContext extends TargetDescriptor {
  /** A dropdown (combobox) attached to this field is open. */
  dropdownOpen?: boolean;
  /** There is a later advanceable field in the same form. */
  hasNext: boolean;
  /** The form/field opted out (data-enter-advance="off"). */
  optedOut?: boolean;
  isComposing?: boolean;
  shiftKey?: boolean;
}

/**
 * Enter inside a form field: advance to the next field, submit from the
 * last advanceable field. Textarea (newline), button/link/checkbox/radio/
 * file/range/color (native activation), and an open dropdown (selection)
 * are never hijacked. Opted-out fields swallow Enter so a search box inside
 * a create form can never submit it by accident.
 */
export function decideEnterAdvance(ctx: EnterAdvanceContext): EnterAdvanceAction {
  if (ctx.isComposing || ctx.shiftKey) return "native";
  const tag = (ctx.tagName ?? "").toUpperCase();
  // Native-activation controls first: preventing Enter on a button inside an
  // opted-out form would cancel its click.
  if (tag === "TEXTAREA" || tag === "BUTTON" || tag === "A") return "native";
  if (tag === "INPUT" && !TEXT_INPUT_TYPES.has((ctx.type ?? "text").toLowerCase())) return "native";
  if (tag !== "INPUT" && tag !== "SELECT") return "native";
  if (ctx.optedOut) return "prevent";
  if (ctx.dropdownOpen) return "native";
  if (tag === "SELECT") return ctx.hasNext ? "advance" : "submit";
  return ctx.hasNext ? "advance" : "submit";
}

/**
 * Tab trap arithmetic: given the focused index among a dialog's focusable
 * elements, where Tab should wrap to — or null to let Tab move naturally.
 * Focus outside the list (-1) is pulled to the first (or last, shift) item
 * so focus can never be stranded behind the dialog.
 */
export function trapTabIndex(current: number, count: number, shiftKey: boolean): number | null {
  if (count <= 0) return null;
  if (current < 0 || current >= count) return shiftKey ? count - 1 : 0;
  if (!shiftKey && current === count - 1) return 0;
  if (shiftKey && current === 0) return count - 1;
  return null;
}
