import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_LAYOUT_PREFS,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  isDrawerViewport,
  layoutStorageKey,
  parseLayoutPrefs,
  serializeLayoutPrefs,
  toggleSection,
  widthFromDrag,
  widthFromKey,
} from "../lib/posLayout.ts";

test("width clamps to min/max bounds", () => {
  assert.equal(clampSidebarWidth(100), SIDEBAR_MIN_WIDTH);
  assert.equal(clampSidebarWidth(9999), SIDEBAR_MAX_WIDTH);
  assert.equal(clampSidebarWidth(400), 400);
  assert.equal(clampSidebarWidth(Number.NaN), SIDEBAR_DEFAULT_WIDTH);
});

test("width never exceeds 45% of viewport but keeps usable minimum", () => {
  assert.equal(clampSidebarWidth(560, 1000), 450);
  assert.equal(clampSidebarWidth(560, 600), SIDEBAR_MIN_WIDTH);
});

test("dragging handle left widens, right narrows", () => {
  assert.equal(widthFromDrag(384, -50), 434);
  assert.equal(widthFromDrag(384, 50), 334);
  assert.equal(widthFromDrag(384, -9999), SIDEBAR_MAX_WIDTH);
});

test("keyboard resize: arrows step, Home/End jump, other keys ignored", () => {
  assert.equal(widthFromKey(384, "ArrowLeft"), 400);
  assert.equal(widthFromKey(384, "ArrowRight"), 368);
  assert.equal(widthFromKey(384, "Home"), SIDEBAR_MIN_WIDTH);
  assert.equal(widthFromKey(384, "End"), SIDEBAR_MAX_WIDTH);
  assert.equal(widthFromKey(384, "Enter"), null);
  assert.equal(widthFromKey(SIDEBAR_MIN_WIDTH, "ArrowRight"), SIDEBAR_MIN_WIDTH);
});

test("drawer below lg breakpoint only", () => {
  assert.equal(isDrawerViewport(390), true);
  assert.equal(isDrawerViewport(1023), true);
  assert.equal(isDrawerViewport(1024), false);
  assert.equal(isDrawerViewport(1440), false);
});

test("section toggle flips only that section", () => {
  const next = toggleSection(DEFAULT_LAYOUT_PREFS.sections, "exchange");
  assert.equal(next.exchange, true);
  assert.equal(next.customer, DEFAULT_LAYOUT_PREFS.sections.customer);
  assert.equal(toggleSection(next, "exchange").exchange, false);
});

test("prefs parse: defaults, valid round-trip, malformed falls back", () => {
  assert.deepEqual(parseLayoutPrefs(null), DEFAULT_LAYOUT_PREFS);
  assert.deepEqual(parseLayoutPrefs("not json"), DEFAULT_LAYOUT_PREFS);
  assert.deepEqual(parseLayoutPrefs('{"width":"wide","collapsed":"yes"}').width, SIDEBAR_DEFAULT_WIDTH);
  const prefs = { width: 9999, collapsed: true, sections: { customer: false, exchange: true, discount: true, payment: false, note: true } };
  const parsed = parseLayoutPrefs(serializeLayoutPrefs(prefs));
  assert.equal(parsed.width, SIDEBAR_MAX_WIDTH);
  assert.equal(parsed.collapsed, true);
  assert.deepEqual(parsed.sections, prefs.sections);
});

test("storage key is per user", () => {
  assert.equal(layoutStorageKey(7), "nfs-pos-layout:7");
  assert.equal(layoutStorageKey(null), "nfs-pos-layout:anon");
  assert.notEqual(layoutStorageKey(7), layoutStorageKey(8));
});

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

test("POS layout: search in product section, cart in right sidebar", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const page = readFileSync(join(here, "../app/(app)/pos/page.tsx"), "utf8");
  const search = page.indexOf('aria-label={t("pos.manualAria")}');
  const grid = page.indexOf("<ProductGrid");
  const sidebar = page.indexOf("<CheckoutSidebar");
  const cart = page.indexOf('aria-label={t("pos.cart")}');
  const customer = page.indexOf('id="customer"');
  // Report 59: compact search sits right-aligned in the Products header
  // row (passed as searchNode), not in a full-width card above the grid.
  assert.ok(page.includes("searchNode={"), "search passed into Products header");
  assert.ok(search > grid, "search field is inside ProductGrid header prop");
  const gridComp = readFileSync(join(here, "../components/pos/ProductGrid.tsx"), "utf8");
  const heading = gridComp.indexOf('posGrid.title');
  const node = gridComp.indexOf("{searchNode}");
  assert.ok(heading > 0 && heading < node, "search right of Products heading, same row");
  assert.match(gridComp, /justify-end gap-2">\s*\{searchNode\}/);
  assert.match(page, /title=\{t\("pos\.keyboardHint"\)\}/, "hint is a tooltip, not a full-width line");
  assert.ok(grid < sidebar, "product section is center, sidebar right");
  assert.ok(sidebar < cart && cart < customer, "cart is first inside right sidebar, before customer");
  assert.equal(page.split('aria-label={t("pos.manualAria")}').length - 1, 1, "single product search field");
  assert.ok(!page.includes("pos-search-results"), "no search dropdown overlay (report 62)");
});

test("POS header: sub-buttons right of heading in the top title bar row", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const page = readFileSync(join(here, "../app/(app)/pos/page.tsx"), "utf8");
  const headerStart = page.indexOf('data-testid="pos-header"');
  const headerEnd = page.indexOf("</header>", headerStart);
  assert.ok(headerStart > 0 && headerEnd > headerStart, "title bar header exists");
  const header = page.slice(headerStart, headerEnd);
  // One wrapping row: heading left, actions pushed right and wrapping
  // within their own right-aligned group on narrow screens.
  assert.match(header, /className="flex flex-wrap items-center/);
  const heading = header.indexOf('t("pos.title")');
  const actions = header.indexOf('data-testid="pos-header-actions"');
  assert.ok(heading > 0 && heading < actions, "actions are right of the POS Checkout heading");
  assert.match(header, /ml-auto flex min-w-0 flex-\[1_1_20rem\] flex-wrap items-center justify-end/);
  // Every sub-button lives inside the header row, compact icon+label,
  // with its original handler/state preserved.
  for (const key of [
    't("pos.customerDisplay")',
    't("pos.paymentSoundOn")',
    't("pos.scanBeepOn")',
    't("pos.scanWithCamera")',
    't("mobileScanner.title")',
    'tx(t, "heldCarts.hold", "Hold cart")',
  ]) {
    assert.ok(header.includes(key), `${key} button is in the header row`);
  }
  for (const handler of [
    "setDisplayLinkOpen(true)",
    "setPaymentSoundEnabled(next)",
    "setScanBeepEnabled(next)",
    "setCameraScannerOpen(true)",
    "setMobileScannerOpen(true)",
    "await holdCart({",
  ]) {
    assert.ok(header.includes(handler), `${handler} preserved in header`);
  }
  assert.equal(header.split("aria-pressed=").length - 1, 2, "sound/beep toggles keep aria-pressed");
  assert.ok(page.includes('const headerButtonClass = "gap-1.5! px-2.5! py-1.5! text-xs"'), "compact button class");
  assert.ok(header.split("className={headerButtonClass}").length - 1 >= 6, "all header buttons compact");
  // Hold moved up: exactly one Hold button, none left below the grid;
  // the resume panel stays in the center column.
  assert.equal(page.split('tx(t, "heldCarts.hold", "Hold cart")').length - 1, 1, "single Hold button");
  assert.ok(headerEnd < page.indexOf("<ProductGrid"), "header row is above the product grid");
  assert.ok(headerEnd < page.indexOf("<CheckoutSidebar"), "header row spans above the checkout sidebar");
  assert.ok(headerEnd < page.indexOf("<HeldCartsPanel"), "held-carts resume panel stays below");
});
