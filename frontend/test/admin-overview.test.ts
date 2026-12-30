import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("dashboard renders admin overview only with reports permission", () => {
  const page = read("../app/(app)/dashboard/page.tsx");
  assert.match(page, /AdminOverview/);
  assert.match(page, /can\(me, "reports"\) && <AdminOverview/);
});

test("admin overview uses the one-call aggregate endpoint", () => {
  const comp = read("../components/AdminOverview.tsx");
  assert.match(comp, /\/reports\/admin-dashboard/);
  for (const k of ["periodDaily", "periodWeekly", "periodMonthly", "bestSellers", "staffTransactions", "inventoryValue"]) {
    assert.ok(comp.includes(`dashboard.${k}`), k);
  }
});

test("offline panel shows system check with honest hardware note", () => {
  const panel = read("../app/(app)/settings/OfflinePanel.tsx");
  assert.match(panel, /offline\.system/);
  assert.match(panel, /offline\.hardwareNote/);
  assert.match(panel, /lowResource/);
});

test("new i18n keys exist in en/ne/es", () => {
  for (const loc of ["en", "ne", "es"]) {
    const s = read(`../lib/locales/${loc}.ts`);
    for (const k of ["dashboard.adminOverview", "dashboard.bestSellers", "dashboard.staffTransactions", "offline.system", "offline.hardwareNote"]) {
      assert.ok(s.includes(`"${k}"`), `${loc} ${k}`);
    }
  }
});
