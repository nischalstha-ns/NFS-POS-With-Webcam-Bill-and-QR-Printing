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
  const prefs = { width: 9999, collapsed: true, sections: { customer: false, exchange: true, discount: true, payment: false } };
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
