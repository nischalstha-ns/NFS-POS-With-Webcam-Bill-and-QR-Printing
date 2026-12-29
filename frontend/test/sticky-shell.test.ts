import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Audit 63: navbar + left sidebar sticky app-wide. Source assertions pin
// the shell contract: viewport-height root, only <main> scrolls, sidebar
// nav scrolls independently, mobile drawer/bottom-nav untouched.
const shell = readFileSync(new URL("../components/AppShell.tsx", import.meta.url), "utf8");
const checkout = readFileSync(new URL("../components/pos/CheckoutSidebar.tsx", import.meta.url), "utf8");

test("shell root is viewport-height with hidden overflow (page itself never scrolls)", () => {
  assert.match(shell, /flex h-dvh flex-1 flex-col overflow-hidden lg:flex-row/);
  assert.doesNotMatch(shell, /min-h-screen flex-1 flex-col lg:flex-row/);
});

test("desktop navbar sticky top with blur background and stacking above content", () => {
  assert.match(shell, /sticky top-0 z-30 hidden shrink-0 items-center gap-4 border-b[^"]*bg-surface\/80[^"]*backdrop-blur-md lg:flex/);
});

test("mobile top bar sticky too", () => {
  assert.match(shell, /sticky top-0 z-30 flex shrink-0 items-center justify-between border-b[^"]*backdrop-blur-md lg:hidden/);
});

test("left sidebar sticky full-height on desktop, fixed drawer on mobile", () => {
  assert.match(shell, /app-sidebar fixed inset-y-0 left-0 z-50[^"]*lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:translate-x-0/);
  // Drawer open/close behaviour unchanged.
  assert.match(shell, /navOpen \? "translate-x-0" : "invisible -translate-x-full lg:visible"/);
});

test("sidebar nav scrolls independently; brand and footer pinned", () => {
  assert.match(shell, /min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-4/);
  assert.match(shell, /flex shrink-0 items-center gap-2\.5 border-b/);
  assert.match(shell, /shrink-0 border-t border-border-subtle p-3/);
});

test("main is the content scroller under the sticky bars", () => {
  assert.match(shell, /min-h-0 min-w-0 flex-1 flex-col overflow-hidden/);
  assert.match(shell, /id="main-content"[^>]*min-h-0 w-full[^"]*flex-1 overflow-y-auto overscroll-contain/);
  // Bottom-nav clearance on phones retained.
  assert.match(shell, /pb-24[^"]*lg:p-8/);
});

test("mobile bottom nav stays fixed; POS checkout sidebar stays full-height", () => {
  assert.match(shell, /fixed inset-x-0 bottom-0 z-30 flex border-t[^"]*lg:hidden/);
  assert.match(checkout, /lg:relative lg:z-auto lg:h-full lg:shrink-0/);
  assert.match(checkout, /min-h-0 flex-1 overflow-y-auto overscroll-contain/);
});
