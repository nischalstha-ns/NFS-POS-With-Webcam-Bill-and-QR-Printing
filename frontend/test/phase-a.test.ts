import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { visibleNavItems } from "../lib/nav.ts";
import { EASY_NAV_HREFS } from "../lib/easyMode.ts";
import {
  advancedEnabled,
  deadStockCsv,
  deadStockTotal,
  exchangeValidityDaysOf,
  normalizeCustomerHistory,
  resolveSettingsTab,
  showTerminalWidget,
  tx,
  validateCustomerEdit,
  visibleLanguageOptions,
  visibleSettingsTabs,
  type DeadStockItem,
} from "../lib/advanced.ts";
import type { AuthUser, ShopSettings } from "../lib/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

const user = (role: string, permissions: string[] = []) =>
  ({ id: 1, name: "u", email: "u@x.test", role, permissions }) as unknown as AuthUser;
const shop = (extra: Record<string, unknown> = {}) =>
  ({ syncRole: "none", serialTracking: false, ...extra }) as unknown as ShopSettings;
const hrefs = (me?: AuthUser, s?: ShopSettings, easy = false) =>
  visibleNavItems(me, s, { easy }).map((i) => i.href);

// --- Nav: Team merged away, normal mode otherwise unchanged -----------------
test("nav: no Team item in normal or Easy mode; /team redirects to Settings > Staff", () => {
  assert.ok(!hrefs(user("admin"), shop()).includes("/team"));
  assert.ok(!hrefs(user("admin"), shop(), true).includes("/team"));
  const teamPage = read("app/(app)/team/page.tsx");
  assert.match(teamPage, /router\.replace\("\/settings\?tab=Staff"\)/);
  const settingsPage = read("app/(app)/settings/page.tsx");
  assert.match(settingsPage, /tab === "Staff" && <TeamPanel \/>/);
});

test("nav: normal mode includes Phase B pages, Team removed", () => {
  const admin = hrefs(user("admin"), shop({ syncRole: "hub", serialTracking: true }));
  assert.deepEqual(admin, [
    "/dashboard",
    "/pos",
    "/orders",
    "/inventory",
    "/purchasing",
    "/customers",
    "/udharo",
    "/sales",
    "/warranty",
    "/reports",
    "/day-end",
    "/expenses",
    "/suppliers",
    "/codes",
    "/branches",
    "/settings",
  ]);
  assert.ok(!admin.includes("/team"));
});

// --- Easy Mode nav ----------------------------------------------------------
test("easy nav: admin gets the ~6-8 daily sections in Easy order", () => {
  assert.deepEqual(hrefs(user("admin"), shop(), true), [...EASY_NAV_HREFS]);
  assert.deepEqual([...EASY_NAV_HREFS], [
    "/pos",
    "/inventory",
    "/sales",
    "/customers",
    "/udharo",
    "/reports",
    "/day-end",
    "/settings",
  ]);
});

test("easy nav: permission rules still apply (cashier, franchisor, signed out)", () => {
  // Cashier without reports right: no Reports, no admin Settings.
  assert.deepEqual(hrefs(user("cashier"), shop(), true), [
    "/pos",
    "/inventory",
    "/sales",
    "/customers",
    "/udharo",
    "/day-end",
  ]);
  // Cashier with reports right gains Reports, still no Settings.
  assert.ok(hrefs(user("cashier", ["reports"]), shop(), true).includes("/reports"));
  assert.ok(!hrefs(user("cashier", ["reports"]), shop(), true).includes("/settings"));
  // Franchisor is read-only: Reports only, even in Easy Mode.
  assert.deepEqual(hrefs(user("franchisor"), shop(), true), ["/reports"]);
  assert.deepEqual(hrefs(undefined, shop(), true), []);
});

// --- Advanced gate ----------------------------------------------------------
test("advanced: default OFF, only explicit true turns it on", () => {
  assert.equal(advancedEnabled(undefined), false);
  assert.equal(advancedEnabled(null), false);
  assert.equal(advancedEnabled(shop() as never), false);
  assert.equal(advancedEnabled({ advancedFeaturesEnabled: false }), false);
  assert.equal(advancedEnabled({ advancedFeaturesEnabled: true }), true);
});

test("advanced: exchange validity defaults to 7, 0 means unlimited", () => {
  assert.equal(exchangeValidityDaysOf(undefined), 7);
  assert.equal(exchangeValidityDaysOf({}), 7);
  assert.equal(exchangeValidityDaysOf({ exchangeValidityDays: 0 }), 0);
  assert.equal(exchangeValidityDaysOf({ exchangeValidityDays: 14 }), 14);
  assert.equal(exchangeValidityDaysOf({ exchangeValidityDays: -3 }), 7);
});

const TABS = [
  "Company",
  "Features",
  "Payments",
  "Online stores",
  "E-mail reports",
  "Branches",
  "Reference Data",
  "Integrations",
  "Backend",
  "VERI*FACTU",
  "Staff",
] as const;

test("advanced OFF hides Verifactu/masters/Woo-Shopify/API-keys/email tabs only", () => {
  const visible = visibleSettingsTabs(TABS, false, true);
  for (const hidden of ["VERI*FACTU", "Reference Data", "Online stores", "Integrations", "E-mail reports"])
    assert.ok(!visible.includes(hidden as never), hidden);
  // Branches, Backend, Staff and daily tabs are unchanged.
  for (const kept of ["Company", "Features", "Payments", "Branches", "Backend", "Staff"])
    assert.ok(visible.includes(kept as never), kept);
});

test("advanced ON brings every tab back (Verifactu still region-gated)", () => {
  assert.deepEqual(visibleSettingsTabs(TABS, true, true), [...TABS]);
  assert.ok(!visibleSettingsTabs(TABS, true, false).includes("VERI*FACTU" as never));
});

test("settings deep link to a hidden tab falls back with redirected flag", () => {
  const visible = visibleSettingsTabs(TABS, false, true);
  assert.deepEqual(resolveSettingsTab("Integrations", visible), {
    tab: "Company",
    redirected: true,
  });
  assert.deepEqual(resolveSettingsTab("Staff", visible), { tab: "Staff", redirected: false });
  assert.deepEqual(resolveSettingsTab(null, visible), { tab: "Company", redirected: false });
  assert.deepEqual(resolveSettingsTab("Nope", visible), { tab: "Company", redirected: true });
});

test("language picker: Spanish hidden while Advanced OFF, back when ON", () => {
  const options = [
    { code: "en", label: "English", native: "English" },
    { code: "ne", label: "Nepali", native: "नेपाली" },
    { code: "es", label: "Spanish", native: "Español" },
  ] as const;
  assert.deepEqual(
    visibleLanguageOptions(options, false).map((o) => o.code),
    ["en", "ne"]
  );
  assert.deepEqual(
    visibleLanguageOptions(options, true).map((o) => o.code),
    ["en", "ne", "es"]
  );
});

test("terminal widget: only with Advanced ON, a configured terminal, amount > 0", () => {
  assert.equal(showTerminalWidget({ advanced: false, terminalProvider: "stripe", amount: 100 }), false);
  assert.equal(showTerminalWidget({ advanced: true, terminalProvider: "none", amount: 100 }), false);
  assert.equal(showTerminalWidget({ advanced: true, terminalProvider: undefined, amount: 100 }), false);
  assert.equal(showTerminalWidget({ advanced: true, terminalProvider: "stripe", amount: 0 }), false);
  assert.equal(showTerminalWidget({ advanced: true, terminalProvider: "square", amount: 100 }), true);
});

// --- tx() fallback until locales land --------------------------------------
test("tx: missing locale key shows English fallback, present key wins", () => {
  const missing = (key: string) => key;
  assert.equal(tx(missing as never, "nav.udharo", "Udharo"), "Udharo");
  assert.equal(
    tx(missing as never, "reports.deadStock.title", "Dead stock — {days} days", { days: 60 }),
    "Dead stock — 60 days"
  );
  const present = () => "उधारो";
  assert.equal(tx(present as never, "nav.udharo", "Udharo"), "उधारो");
});

// --- Dead stock -------------------------------------------------------------
const deadItems: DeadStockItem[] = [
  {
    productId: 1,
    name: 'Kurti "Festival", Red',
    nfsCode: "NFS-001",
    size: "M",
    color: "Red",
    stock: 4,
    costValue: 3200.5,
    lastSaleAt: "2026-09-01T10:00:00.000Z",
    daysSinceSale: 119,
    suggestedDiscountPct: 30,
  },
  {
    productId: 2,
    name: "Plain Tee",
    nfsCode: null,
    size: null,
    color: null,
    stock: 10,
    costValue: 1500,
    lastSaleAt: null,
    daysSinceSale: null,
    suggestedDiscountPct: 20,
  },
];

test("dead stock: total sums value locked", () => {
  assert.equal(deadStockTotal(deadItems), 4700.5);
  assert.equal(deadStockTotal([]), 0);
});

test("dead stock CSV: header, escaped cells, blank nulls, TOTAL row", () => {
  const csv = deadStockCsv(deadItems);
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^Product,NFS code,Size,Color,Stock,Value locked,Last sold,Days since sale,Suggested discount %$/);
  assert.equal(lines[1], '"Kurti ""Festival"", Red",NFS-001,M,Red,4,3200.50,2026-09-01,119,30');
  assert.equal(lines[2], "Plain Tee,,,,10,1500.00,,,20");
  assert.equal(lines[3], "TOTAL,,,,,4700.50,,,");
});

test("dead stock CSV: spreadsheet formulas in names are defused", () => {
  const csv = deadStockCsv([{ ...deadItems[1], name: "=HYPERLINK(\"http://x\")", size: " @SUM(A1)" }]);
  const line = csv.trimEnd().split("\r\n")[1];
  assert.ok(line.startsWith("\"'=HYPERLINK"), line);
  assert.ok(line.includes("' @SUM(A1)"), line);
});

// --- Customer edit + history ------------------------------------------------
test("customer edit validation: name/phone required, phone shape, address cap", () => {
  assert.deepEqual(validateCustomerEdit({ name: "  ", phone: "", address: "" }), {
    name: "nameRequired",
    phone: "phoneRequired",
  });
  assert.deepEqual(validateCustomerEdit({ name: "Sita", phone: "abc", address: "" }), {
    phone: "phoneInvalid",
  });
  assert.deepEqual(
    validateCustomerEdit({ name: "Sita", phone: "9841234567", address: "Baneshwor" }),
    {}
  );
  assert.deepEqual(
    validateCustomerEdit({ name: "Sita", phone: "+977 984-1234567", address: "x".repeat(301) }),
    { address: "addressTooLong" }
  );
});

test("customer history: contract shape and alias fields both normalise", () => {
  const h = normalizeCustomerHistory({
    invoices: [
      { id: 7, invoiceNumber: "INV-7", createdAt: "2026-12-01T00:00:00Z", total: 2500, due: 500 },
      { id: 8, grandTotal: "1000", balance: 0 },
    ],
    duePayments: [{ id: 1, createdAt: "2026-12-05T00:00:00Z", amount: 500, method: "eSewa" }],
    returns: [{ id: 3, invoiceNumber: "INV-7", refundAmount: 800, reason: "Size" }],
  });
  assert.deepEqual(h.invoices[0], {
    id: 7,
    label: "INV-7",
    date: "2026-12-01T00:00:00Z",
    total: 2500,
    due: 500,
  });
  assert.equal(h.invoices[1].total, 1000);
  assert.equal(h.invoices[1].label, "#8");
  assert.equal(h.duePayments[0].method, "eSewa");
  assert.equal(h.returns[0].amount, 800);
  assert.deepEqual(normalizeCustomerHistory(null), { invoices: [], duePayments: [], returns: [] });
  assert.deepEqual(normalizeCustomerHistory({}), { invoices: [], duePayments: [], returns: [] });
});

// --- Wiring guards (source-level, like other frontend tests) ----------------
test("wiring: advanced toggle, dead-stock, customer endpoints use the contract", () => {
  const features = read("app/(app)/settings/FeaturesTab.tsx");
  assert.match(features, /advancedFeaturesEnabled: next/);
  assert.match(features, /exchangeValidityDays: days/);
  assert.match(features, /rollback/i);

  const dead = read("app/(app)/reports/DeadStockSection.tsx");
  assert.match(dead, /\/reports\/dead-stock\?days=\$\{days\}/);

  const panels = read("app/(app)/customers/CustomerPanels.tsx");
  assert.match(panels, /api\.patch.*\/customers\/\$\{customer\.id\}/);
  assert.match(panels, /\/customers\/\$\{customer\.id\}\/history/);

  const pos = read("app/(app)/pos/page.tsx");
  assert.equal(pos.match(/showTerminalWidget\(/g)?.length, 2);
});
