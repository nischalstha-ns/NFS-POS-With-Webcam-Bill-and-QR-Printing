import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  decideEnterAdvance,
  decideGlobalShortcut,
  decideRovingKey,
  isTypingTarget,
  moveIndex,
  trapTabIndex,
} from "../lib/keyboard.ts";
import { en } from "../lib/locales/en.ts";
import { es } from "../lib/locales/es.ts";
import { ne } from "../lib/locales/ne.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

// ---------- typing guard ----------

test("text-entry targets count as typing; buttons/checkboxes do not", () => {
  for (const type of ["text", "search", "email", "password", "number", "date", "month"]) {
    assert.equal(isTypingTarget({ tagName: "INPUT", type }), true, type);
  }
  assert.equal(isTypingTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(isTypingTarget({ tagName: "SELECT" }), true);
  assert.equal(isTypingTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isTypingTarget({ tagName: "INPUT", role: "combobox", type: "text" }), true);
  for (const type of ["checkbox", "radio", "button", "submit", "file", "range"]) {
    assert.equal(isTypingTarget({ tagName: "INPUT", type }), false, type);
  }
  assert.equal(isTypingTarget({ tagName: "BUTTON" }), false);
  assert.equal(isTypingTarget({ tagName: "BODY" }), false);
  assert.equal(isTypingTarget(null), false);
});

// ---------- global shortcuts ----------

const idle = { typing: false, modalOpen: false };

test("? opens help only when not typing and no modal is open", () => {
  assert.deepEqual(decideGlobalShortcut({ key: "?" }, idle), { action: "help" });
  assert.deepEqual(decideGlobalShortcut({ key: "?" }, { typing: true, modalOpen: false }), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "?" }, { typing: false, modalOpen: true }), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "?", ctrlKey: true }, idle), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "?", repeat: true }, idle), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "?", isComposing: true }, idle), { action: "none" });
});

test("Alt+1-9 jumps sections, never while typing or behind a modal", () => {
  assert.deepEqual(decideGlobalShortcut({ key: "1", altKey: true }, idle), { action: "nav", index: 0 });
  assert.deepEqual(decideGlobalShortcut({ key: "9", altKey: true }, idle), { action: "nav", index: 8 });
  assert.deepEqual(decideGlobalShortcut({ key: "0", altKey: true }, idle), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "3", altKey: true }, { typing: true, modalOpen: false }), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "3", altKey: true }, { typing: false, modalOpen: true }), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "3" }, idle), { action: "none" }); // scanner digits are safe
  // macOS Option+2 types "™" — the physical code still identifies the digit.
  assert.deepEqual(decideGlobalShortcut({ key: "™", code: "Digit2", altKey: true }, idle), { action: "nav", index: 1 });
});

test("Ctrl/Cmd+K is the defined exception allowed while typing", () => {
  assert.deepEqual(decideGlobalShortcut({ key: "k", ctrlKey: true }, { typing: true, modalOpen: false }), { action: "search" });
  assert.deepEqual(decideGlobalShortcut({ key: "K", metaKey: true }, idle), { action: "search" });
  assert.deepEqual(decideGlobalShortcut({ key: "k", ctrlKey: true }, { typing: false, modalOpen: true }), { action: "none" });
  assert.deepEqual(decideGlobalShortcut({ key: "k" }, idle), { action: "none" });
});

// ---------- roving lists ----------

test("moveIndex wraps and lands sensibly from no selection", () => {
  assert.equal(moveIndex(0, 1, 5), 1);
  assert.equal(moveIndex(4, 1, 5), 0);
  assert.equal(moveIndex(0, -1, 5), 4);
  assert.equal(moveIndex(-1, 1, 5), 0);
  assert.equal(moveIndex(-1, -1, 5), 4);
  assert.equal(moveIndex(0, 1, 0), -1);
});

const rowCtx = {
  count: 10,
  current: 3,
  orientation: "vertical" as const,
  onItem: true,
  editable: false,
  hasOpenAction: true,
  hasCheckbox: true,
};

test("arrows/Home/End/Page move in a vertical list", () => {
  assert.deepEqual(decideRovingKey("ArrowDown", rowCtx), { type: "move", index: 4 });
  assert.deepEqual(decideRovingKey("ArrowUp", rowCtx), { type: "move", index: 2 });
  assert.deepEqual(decideRovingKey("ArrowRight", rowCtx), { type: "none" });
  assert.deepEqual(decideRovingKey("Home", rowCtx), { type: "first" });
  assert.deepEqual(decideRovingKey("End", rowCtx), { type: "last" });
  assert.deepEqual(decideRovingKey("PageDown", rowCtx), { type: "move", index: 9 });
  assert.deepEqual(decideRovingKey("PageUp", rowCtx), { type: "move", index: 0 });
});

test("horizontal lists use Left/Right; grids use all four", () => {
  const h = { ...rowCtx, orientation: "horizontal" as const };
  assert.deepEqual(decideRovingKey("ArrowRight", h), { type: "move", index: 4 });
  assert.deepEqual(decideRovingKey("ArrowDown", h), { type: "none" });
  const g = { ...rowCtx, orientation: "grid" as const };
  assert.deepEqual(decideRovingKey("ArrowLeft", g), { type: "move", index: 2 });
  assert.deepEqual(decideRovingKey("ArrowDown", g), { type: "move", index: 4 });
});

test("Enter opens and Space toggles only from the row itself", () => {
  assert.deepEqual(decideRovingKey("Enter", rowCtx), { type: "open" });
  assert.deepEqual(decideRovingKey(" ", rowCtx), { type: "toggle" });
  // On a button/checkbox inside the row, Enter/Space stay native.
  assert.deepEqual(decideRovingKey("Enter", { ...rowCtx, onItem: false }), { type: "none" });
  assert.deepEqual(decideRovingKey(" ", { ...rowCtx, onItem: false }), { type: "none" });
  assert.deepEqual(decideRovingKey("Enter", { ...rowCtx, hasOpenAction: false }), { type: "none" });
  assert.deepEqual(decideRovingKey(" ", { ...rowCtx, hasCheckbox: false }), { type: "none" });
});

test("editing controls keep their keys inside a row", () => {
  const editing = { ...rowCtx, editable: true, onItem: false };
  for (const key of ["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "]) {
    assert.deepEqual(decideRovingKey(key, editing), { type: "none" }, key);
  }
});

// ---------- form Enter-advance ----------

test("Enter advances through fields and submits from the last", () => {
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "text", hasNext: true }), "advance");
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "number", hasNext: false }), "submit");
  assert.equal(decideEnterAdvance({ tagName: "SELECT", hasNext: true }), "advance");
  assert.equal(decideEnterAdvance({ tagName: "SELECT", hasNext: false }), "submit");
});

test("Enter is never hijacked from textarea/buttons/checkboxes/dropdowns", () => {
  assert.equal(decideEnterAdvance({ tagName: "TEXTAREA", hasNext: true }), "native");
  assert.equal(decideEnterAdvance({ tagName: "BUTTON", hasNext: true }), "native");
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "checkbox", hasNext: true }), "native");
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "file", hasNext: true }), "native");
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "text", hasNext: true, dropdownOpen: true }), "native");
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "text", hasNext: true, shiftKey: true }), "native");
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "text", hasNext: true, isComposing: true }), "native");
});

test("opted-out fields swallow Enter instead of submitting early", () => {
  assert.equal(decideEnterAdvance({ tagName: "INPUT", type: "text", hasNext: true, optedOut: true }), "prevent");
  // ...but a button in an opted-out form still activates natively.
  assert.equal(decideEnterAdvance({ tagName: "BUTTON", hasNext: true, optedOut: true }), "native");
});

// ---------- focus trap ----------

test("Tab wraps at both ends and recovers focus from outside", () => {
  assert.equal(trapTabIndex(2, 3, false), 0);
  assert.equal(trapTabIndex(0, 3, true), 2);
  assert.equal(trapTabIndex(1, 3, false), null);
  assert.equal(trapTabIndex(1, 3, true), null);
  assert.equal(trapTabIndex(-1, 3, false), 0);
  assert.equal(trapTabIndex(-1, 3, true), 2);
  assert.equal(trapTabIndex(0, 0, false), null);
});

// ---------- i18n parity ----------

test("en/es/ne locale key sets are identical, including shortcut help", () => {
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(es).sort(), enKeys);
  assert.deepEqual(Object.keys(ne).sort(), enKeys);
  for (const key of enKeys.filter((k) => k.startsWith("shortcuts.") || k === "shell.skipToContent")) {
    assert.ok((en as Record<string, string>)[key].length > 0, key);
    assert.ok((es as Record<string, string>)[key].length > 0, key);
    assert.ok((ne as Record<string, string>)[key].length > 0, key);
  }
});

// ---------- wiring (source assertions, same style as pos-keyboard tests) ----------

test("shell has skip link, shortcut help, Alt+digit hints and roving sidebar", () => {
  const shell = read("components/AppShell.tsx");
  assert.match(shell, /className="skip-link"/);
  assert.match(shell, /id="main-content"/);
  assert.match(shell, /ShortcutHelp/);
  assert.match(shell, /aria-keyshortcuts=\{itemIndex < 9/);
  assert.match(shell, /aria-current=\{active \? "page"/);
  assert.match(shell, /useMenuKeyboard/);
});

test("dialogs share the focus trap; POS review keeps its own Escape", () => {
  assert.match(read("components/ui/Modal.tsx"), /useFocusTrap/);
  for (const f of [
    "components/GlobalSearch.tsx",
    "components/CameraScannerModal.tsx",
    "components/BarcodeLabelModal.tsx",
    "components/SettleDueModal.tsx",
    "components/StockAdjustModal.tsx",
    "components/PasswordConfirm.tsx",
    "app/(app)/sales/page.tsx",
    "app/(app)/settings/IntegrationsTab.tsx",
  ]) {
    assert.match(read(f), /useFocusTrap/, f);
  }
  const review = read("components/pos/PaymentReview.tsx");
  assert.match(review, /escape: false/);
  assert.match(review, /restoreFocus: false/);
});

test("global search is a combobox with activedescendant; forms advance on Enter", () => {
  const search = read("components/GlobalSearch.tsx");
  assert.match(search, /aria-activedescendant/);
  assert.match(search, /role="listbox"/);
  assert.match(read("app/providers.tsx"), /FormEnterAdvance/);
  assert.match(read("components/ProductModal.tsx"), /data-enter-advance="off"/);
});

test("interactive tables expose roving rows; sales row opens with Enter", () => {
  for (const f of [
    "app/(app)/inventory/page.tsx",
    "app/(app)/customers/page.tsx",
    "app/(app)/sales/page.tsx",
    "app/(app)/purchasing/page.tsx",
    "app/(app)/branches/page.tsx",
    "app/(app)/settings/UsersPanel.tsx",
    "components/codes/AllCodesTab.tsx",
    "components/codes/QueueTab.tsx",
    "components/codes/HistoryTab.tsx",
    "components/codes/PrintersTab.tsx",
  ]) {
    const src = read(f);
    assert.match(src, /data-kb-row/, f);
    assert.match(src, /useRovingNavigation/, f);
  }
  assert.match(read("app/(app)/sales/page.tsx"), /data-kb-open/);
});

test("focus ring, skip link and row focus styles exist in CSS", () => {
  const css = read("app/globals.css");
  assert.match(css, /:focus-visible \{ outline: 2px solid var\(--brand\)/);
  assert.match(css, /\.skip-link:focus-visible/);
  assert.match(css, /\[data-kb-row\]:focus/);
  assert.match(css, /\.app-sidebar\[data-open="true"\]/);
});
