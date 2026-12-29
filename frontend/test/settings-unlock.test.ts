// Settings 1-hour unlock wiring + PAN save clarity (2026-12-29).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

test("settings saves try first, prompt only after the hour, unlock then retry", () => {
  const pc = read("components/PasswordConfirm.tsx");
  assert.match(pc, /withSettingsUnlock/);
  assert.match(pc, /return await onSubmit\(""\)/, "inside grace: save without prompt");
  assert.match(pc, /SETTINGS_UNLOCK_REQUIRED/);
  assert.match(pc, /api\.post\("\/settings\/unlock", \{ password \}\)/);
  const saver = read("app/(app)/settings/useSaver.ts");
  assert.match(saver, /withSettingsUnlock/);
  assert.match(saver, /describeApiError/, "failed save is shown, never silent");
});

test("settings page shows unlock countdown and Lock now", () => {
  const page = read("app/(app)/settings/page.tsx");
  assert.match(page, /SettingsUnlockBar/);
  assert.match(page, /\/settings\/unlock\/status/);
  assert.match(page, /\/settings\/unlock\/lock/);
  assert.match(page, /settings\.unlock\.lockNow/);
});

test("PAN save: invalid PAN cannot save, saved PAN confirmed, POS warning links to settings", () => {
  const tab = read("app/(app)/settings/NepalBillingTab.tsx");
  assert.match(tab, /pan\.trim\(\)\.length > 0\) && !panOk/, "partial PAN blocked before save");
  assert.match(tab, /settings\.nepalBilling\.panSaved/);
  const pos = read("app/(app)/pos/page.tsx");
  assert.match(pos, /\/settings\?tab=Nepal%20Billing/);
});

test("high-risk actions still ask password every time", () => {
  for (const rel of ["app/(app)/settings/UpdatesTab.tsx", "app/(app)/settings/OfflinePanel.tsx", "app/(app)/sales/page.tsx"]) {
    const src = read(rel);
    assert.match(src, /withPasswordConfirm/, rel);
    assert.doesNotMatch(src, /withSettingsUnlock/, rel);
  }
});

test("codes: exact print count, scroll fix, bulk generate wiring", () => {
  const pc = read("components/codes/PrintCenterTab.tsx");
  assert.match(pc, /codes\.exactCount/, "selected x copies = labels shown");
  assert.doesNotMatch(pc, /max-h-96[^"]*overflow-y-auto/, "no nested vertical scroll trap in selected list");
  assert.doesNotMatch(pc, /Math\.min\(grid\.labelsPerPage, 240\)/, "preview not silently capped");
  const css = read("app/globals.css");
  assert.match(css, /\.codes-scroll-x \{[^}]*overflow-y: hidden/s);
  for (const rel of ["components/codes/AllCodesTab.tsx", "components/codes/UnitCodesTab.tsx", "components/codes/QueueTab.tsx", "components/codes/HistoryTab.tsx"]) {
    assert.doesNotMatch(read(rel), /className="overflow-x-auto"/, rel);
  }
  const unit = read("components/codes/UnitCodesTab.tsx");
  assert.match(unit, /codes\.unitBulkTitle/);
  assert.match(unit, /\/codes\/units\/generate/);
  assert.match(unit, /setSelected\(new Set\(allIds\)\)/, "generated auto-selected");
  assert.match(unit, /codes\.unitSelectAllPage/);
});

test("codes scroll: shell main chains wheel, codes page cannot stretch wider than scroller", () => {
  const shell = read("components/AppShell.tsx");
  assert.doesNotMatch(shell, /id="main-content"[^>]*overscroll-contain/, "main must not trap wheel chaining");
  assert.match(shell, /id="main-content"[^>]*overflow-y-auto/);
  const page = read("app/(app)/codes/page.tsx");
  assert.match(page, /min-w-0 touch-pan-y flex-col/);
  assert.match(page, /tabpanel"[^>]*className="min-w-0"/);
  const unit = read("components/codes/UnitCodesTab.tsx");
  assert.doesNotMatch(unit, /overflow-y-auto/, "no nested vertical scroll traps in Codes tabs");
});
