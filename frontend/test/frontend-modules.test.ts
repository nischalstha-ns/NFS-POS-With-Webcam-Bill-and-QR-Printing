import { test } from "node:test";
import assert from "node:assert/strict";
import { isPublicPath } from "../lib/publicPaths.ts";
import { visibleNavItems } from "../lib/nav.ts";
import { en } from "../lib/locales/en.ts";
import { es } from "../lib/locales/es.ts";
import { ne } from "../lib/locales/ne.ts";
import type { AuthUser, ShopSettings } from "../lib/types.ts";

const user = (role: string, permissions: string[] = []) =>
  ({ id: 1, name: "u", email: "u@x.test", role, permissions }) as unknown as AuthUser;
const shop = (extra: Record<string, unknown> = {}) =>
  ({ syncRole: "standalone", serialTracking: false, ...extra }) as unknown as ShopSettings;
const hrefs = (me?: AuthUser, s?: ShopSettings) => visibleNavItems(me, s).map((i) => i.href);

test("public paths: landing, customer display and portal never bounce to staff login", () => {
  for (const p of ["/", "/display", "/me/abc123", "/me"]) assert.equal(isPublicPath(p), true, p);
  for (const p of ["/dashboard", "/pos", "/settings", "/login", "/onboarding", "/displayx", "/me2/x"])
    assert.equal(isPublicPath(p), false, p);
});

test("nav visibility: cashier without grants sees staff sections only, no admin/perm sections", () => {
  const h = hrefs(user("cashier"), shop());
  assert.ok(h.includes("/dashboard") && h.includes("/pos") && h.includes("/inventory"));
  for (const hidden of ["/settings", "/team", "/codes", "/orders", "/purchasing", "/reports", "/branches", "/warranty"])
    assert.ok(!h.includes(hidden), hidden);
});

test("nav visibility: granted perms, serial tracking, admin and franchisor rules", () => {
  const cashier = hrefs(user("cashier", ["orders", "reports"]), shop({ serialTracking: true }));
  assert.ok(cashier.includes("/orders") && cashier.includes("/reports") && cashier.includes("/warranty"));
  assert.ok(!cashier.includes("/purchasing"));

  const admin = hrefs(user("admin"), shop({ syncRole: "hub", serialTracking: true }));
  assert.equal(admin.length, 16); // Phase A+B: -Team +Udharo/Day-end/Expenses/Suppliers

  // Franchisor: reports + hub branches only.
  assert.deepEqual(hrefs(user("franchisor"), shop({ syncRole: "hub" })), ["/reports", "/branches"]);
  assert.deepEqual(hrefs(user("franchisor"), shop()), ["/reports"]);
  assert.deepEqual(hrefs(undefined, shop()), []);
});

test("i18n parity: en/es/ne have identical keys and placeholders", () => {
  const keys = Object.keys(en).sort();
  assert.deepEqual(Object.keys(es).sort(), keys);
  assert.deepEqual(Object.keys(ne).sort(), keys);
  const placeholders = (v: string) => [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const k of keys as (keyof typeof en)[]) {
    assert.deepEqual(placeholders(es[k]), placeholders(en[k]), `es ${k}`);
    assert.deepEqual(placeholders(ne[k]), placeholders(en[k]), `ne ${k}`);
    assert.ok(en[k].trim() && es[k].trim() && ne[k].trim(), k);
  }
});
