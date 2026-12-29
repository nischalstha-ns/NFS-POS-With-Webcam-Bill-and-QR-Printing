import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MRU_CAP,
  decideEnter,
  emptyPrefs,
  filterOptions,
  isRecent,
  lastChosenDefaults,
  mergeNonDirty,
  nextEntryIndex,
  orderByMru,
  parsePrefs,
  prefsStorageKey,
  recordMru,
  recordUse,
  sortNewestFirst,
} from "../lib/productEntry.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

// ---------- MRU recording ----------

test("recordMru puts the newest value first and de-dupes case-insensitively", () => {
  assert.deepEqual(recordMru(["Snacks", "Groceries"], "Beverages"), ["Beverages", "Snacks", "Groceries"]);
  assert.deepEqual(recordMru(["Snacks", "Groceries"], "snacks"), ["snacks", "Groceries"]);
  assert.deepEqual(recordMru(["Snacks"], "  Beverages  "), ["Beverages", "Snacks"]);
});

test("recordMru ignores blanks and caps the list", () => {
  assert.deepEqual(recordMru(["Snacks"], "   "), ["Snacks"]);
  const many = Array.from({ length: MRU_CAP + 5 }, (_, i) => `c${i}`);
  let list: string[] = [];
  for (const v of many) list = recordMru(list, v);
  assert.equal(list.length, MRU_CAP);
  assert.equal(list[0], many[many.length - 1]);
});

test("recordUse remembers MRU + last-chosen for category/unit/supplier/tax/product", () => {
  const prefs = recordUse(emptyPrefs(), {
    category: "Snacks",
    unit: "PCS",
    supplierId: 7,
    taxRate: 13,
    productName: "Wai Wai",
  });
  assert.deepEqual(prefs.mru.category, ["Snacks"]);
  assert.deepEqual(prefs.mru.unit, ["PCS"]);
  assert.deepEqual(prefs.mru.supplier, ["7"]);
  assert.deepEqual(prefs.mru.tax, ["13"]);
  assert.deepEqual(prefs.mru.product, ["Wai Wai"]);
  assert.deepEqual(prefs.last, { category: "Snacks", unit: "PCS", supplierId: 7, taxRate: 13 });

  const next = recordUse(prefs, { category: "Beverages", unit: "PCS", supplierId: null, taxRate: 13, productName: "Coke" });
  assert.deepEqual(next.mru.category, ["Beverages", "Snacks"]);
  assert.deepEqual(next.mru.unit, ["PCS"]); // no duplicate
  assert.equal(next.last.supplierId, null); // "none" is a remembered choice
  assert.deepEqual(next.mru.supplier, ["7"]); // …but stays in recent list
  assert.deepEqual(next.mru.product, ["Coke", "Wai Wai"]);
  // Input prefs are never mutated.
  assert.deepEqual(prefs.mru.category, ["Snacks"]);
});

test("recordUse skips blank category/unit and non-finite tax", () => {
  const prefs = recordUse(emptyPrefs(), { category: " ", unit: "", taxRate: Number.NaN });
  assert.deepEqual(prefs.mru, emptyPrefs().mru);
  assert.equal(prefs.last.category, undefined);
  assert.equal(prefs.last.unit, undefined);
});

test("clearing category/unit clears the remembered default but keeps recents", () => {
  const prefs = recordUse(emptyPrefs(), { category: "Snacks", unit: "PCS" });
  const cleared = recordUse(prefs, { category: "", unit: "" });
  assert.equal(cleared.last.category, undefined);
  assert.equal(cleared.last.unit, undefined);
  assert.deepEqual(cleared.mru.category, ["Snacks"]);
  assert.deepEqual(cleared.mru.unit, ["PCS"]);
});

// ---------- MRU ordering / filtering ----------

test("orderByMru puts recent options first in MRU order, rest untouched", () => {
  const options = ["Beverages", "Groceries", "Snacks", "Toys"];
  assert.deepEqual(orderByMru(options, ["Snacks", "Beverages"], (c) => c), [
    "Snacks",
    "Beverages",
    "Groceries",
    "Toys",
  ]);
  assert.deepEqual(orderByMru(options, [], (c) => c), options);
});

test("orderByMru matches case-insensitively and skips MRU values with no option", () => {
  const units = [{ value: "PCS" }, { value: "BOX" }, { value: "KGS" }];
  assert.deepEqual(
    orderByMru(units, ["kgs", "DELETED", "pcs"], (u) => u.value).map((u) => u.value),
    ["KGS", "PCS", "BOX"]
  );
  assert.equal(isRecent("pcs", ["PCS"]), true);
  assert.equal(isRecent("", ["PCS"]), false);
  assert.equal(isRecent("BOX", ["PCS"]), false);
});

test("filterOptions ranks prefix before substring, keeping MRU order inside groups", () => {
  const options = ["Snacks", "Beverages", "Stationery", "Sweets"];
  assert.deepEqual(filterOptions(options, "s", (c) => c), ["Snacks", "Stationery", "Sweets", "Beverages"]);
  assert.deepEqual(filterOptions(options, "tat", (c) => c), ["Stationery"]);
  assert.deepEqual(filterOptions(options, "", (c) => c), options);
  assert.deepEqual(filterOptions(options, "zzz", (c) => c), []);
});

// ---------- last-chosen prefill ----------

test("lastChosenDefaults only carries remembered values", () => {
  assert.deepEqual(lastChosenDefaults({}), {});
  assert.deepEqual(lastChosenDefaults({ category: "Snacks", supplierId: null, taxRate: 0 }), {
    category: "Snacks",
    supplierId: null,
    taxRate: 0,
  });
});

test("mergeNonDirty never overwrites typed or provided fields", () => {
  const current = { category: "Typed by user", unit: "", supplierId: null as number | null, taxRate: 0 };
  const defaults = { category: "Snacks", unit: "PCS", supplierId: 7, taxRate: 13 };
  assert.deepEqual(mergeNonDirty(current, defaults, { category: true }), {
    category: "Typed by user",
    unit: "PCS",
    supplierId: 7,
    taxRate: 13,
  });
  // Lookup prefill category wins over the remembered one.
  assert.equal(mergeNonDirty(current, defaults, {}, { category: true }).category, "Typed by user");
  assert.deepEqual(mergeNonDirty(current, {}, {}), current);
});

// ---------- Enter navigation ----------

test("Enter advances through fields and submits only from the final field", () => {
  assert.equal(decideEnter({ key: "Enter", fieldKind: "text" }), "advance");
  assert.equal(decideEnter({ key: "Enter", fieldKind: "number" }), "advance");
  assert.equal(decideEnter({ key: "Enter", fieldKind: "select" }), "advance");
  assert.equal(decideEnter({ key: "Enter", fieldKind: "combobox", isFinal: true }), "submit");
  assert.equal(decideEnter({ key: "Enter", fieldKind: "text", isFinal: true }), "submit");
});

test("Enter in an open dropdown selects the highlighted option instead", () => {
  assert.equal(
    decideEnter({ key: "Enter", fieldKind: "combobox", dropdownOpen: true, hasHighlight: true }),
    "select-highlight"
  );
  // Even on the final field — selecting must not also submit.
  assert.equal(
    decideEnter({ key: "Enter", fieldKind: "combobox", dropdownOpen: true, hasHighlight: true, isFinal: true }),
    "select-highlight"
  );
  // Open but nothing highlighted (typed free text, no match): value stands, advance.
  assert.equal(decideEnter({ key: "Enter", fieldKind: "combobox", dropdownOpen: true }), "advance");
});

test("Enter is never claimed in textarea/button/checkbox, Shift+Enter, or IME composition", () => {
  for (const fieldKind of ["textarea", "button", "checkbox", "other"] as const) {
    assert.equal(decideEnter({ key: "Enter", fieldKind, isFinal: true }), "none");
  }
  assert.equal(decideEnter({ key: "Enter", fieldKind: "text", shiftKey: true }), "none");
  assert.equal(decideEnter({ key: "Enter", fieldKind: "text", composing: true }), "none");
  assert.equal(decideEnter({ key: "Tab", fieldKind: "text" }), "none");
});

test("nextEntryIndex skips disabled fields and reports the end", () => {
  assert.equal(nextEntryIndex(0, [false, false, false]), 1);
  assert.equal(nextEntryIndex(0, [false, true, false]), 2); // e.g. discount value disabled
  assert.equal(nextEntryIndex(2, [false, false, false]), -1); // final field → submit
  assert.equal(nextEntryIndex(0, [false, true, true]), -1);
});

// ---------- inventory ordering ----------

test("sortNewestFirst puts recent entries on top, id breaks ties, input untouched", () => {
  const items = [
    { id: 1, createdAt: "2026-12-20T10:00:00Z" },
    { id: 3, createdAt: "2026-12-26T10:00:00Z" },
    { id: 2, createdAt: "2026-12-26T10:00:00Z" },
    { id: 4, createdAt: "not-a-date" },
  ];
  assert.deepEqual(sortNewestFirst(items).map((p) => p.id), [3, 2, 1, 4]);
  assert.deepEqual(items.map((p) => p.id), [1, 3, 2, 4]);
});

// ---------- persistence ----------

test("prefs storage key is per user with an anon fallback", () => {
  assert.equal(prefsStorageKey(42), "nfs-pos-product-entry:v1:42");
  assert.equal(prefsStorageKey(null), "nfs-pos-product-entry:v1:anon");
  assert.equal(prefsStorageKey(undefined), "nfs-pos-product-entry:v1:anon");
});

test("parsePrefs round-trips and survives corrupt/foreign data", () => {
  const prefs = recordUse(emptyPrefs(), { category: "Snacks", unit: "PCS", supplierId: 7, taxRate: 13 });
  assert.deepEqual(parsePrefs(JSON.stringify(prefs)), prefs);
  assert.deepEqual(parsePrefs(null), emptyPrefs());
  assert.deepEqual(parsePrefs("{broken"), emptyPrefs());
  assert.deepEqual(parsePrefs('"a string"'), emptyPrefs());
  const foreign = parsePrefs(JSON.stringify({ mru: { category: ["Ok", 5, ""], bogus: ["x"] }, last: { taxRate: "13", unit: "PCS" } }));
  assert.deepEqual(foreign.mru.category, ["Ok"]);
  assert.equal(foreign.last.taxRate, undefined);
  assert.equal(foreign.last.unit, "PCS");
});

// ---------- wiring + locale parity (source checks) ----------

test("ProductModal wires MRU comboboxes, Enter order and fast entry; inventory sorts newest first", () => {
  const modal = read("components/ProductModal.tsx");
  assert.match(modal, /orderByMru\(all, prefs\.mru\.category/);
  assert.match(modal, /orderByMru\(units, prefs\.mru\.unit/);
  assert.match(modal, /orderByMru\(list, prefs\.mru\.supplier/);
  assert.match(modal, /mergeNonDirty\(getValues\(\), defaults, dirtyFields/);
  assert.match(modal, /decideEnter\(/);
  assert.match(modal, /submittingRef\.current/); // double-submit guard
  assert.match(modal, /fastEntry/);
  assert.match(modal, /reservedNfsCode/); // reserved-code logic preserved
  const inventory = read("app/(app)/inventory/page.tsx");
  assert.match(inventory, /useProducts\(debouncedSearch, \{ lowStock: lowStockOnly, sort, pageSize: 100 \}\)/); // server sort, default newest
  const combobox = read("components/ui/Combobox.tsx");
  assert.match(combobox, /role="combobox"/);
  assert.match(combobox, /role="listbox"/);
  assert.match(combobox, /onMouseEnter=\{\(\) => setHighlight\(i\)\}/); // hover mirrors keyboard highlight
});

test("en/es/ne locale parity for product-entry keys", () => {
  const keys = [
    "productModal.fastEntry",
    "productModal.enterHint",
    "productModal.savedNext",
    "productModal.recent",
    "productModal.noMatches",
  ];
  for (const locale of ["en", "es", "ne"]) {
    const src = read(`lib/locales/${locale}.ts`);
    for (const key of keys) assert.ok(src.includes(`"${key}"`), `${locale} missing ${key}`);
  }
  // Full key-set parity across the three dictionaries.
  const keySet = (locale: string) =>
    new Set([...read(`lib/locales/${locale}.ts`).matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]));
  assert.deepEqual(keySet("es"), keySet("en"));
  assert.deepEqual(keySet("ne"), keySet("en"));
});
