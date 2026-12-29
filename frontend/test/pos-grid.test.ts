import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GRID_PREFS,
  categoriesOf,
  displayStock,
  exactCodeMatch,
  favoritesStorageKey,
  filterProducts,
  gridColumns,
  gridEmptyState,
  gridStorageKey,
  matchesQuery,
  minPrice,
  nextGridIndex,
  parseFavorites,
  parseGridPrefs,
  quickAccessIds,
  searchRank,
  serializeGridPrefs,
  stockState,
  toggleFavorite,
  variantChips,
} from "../lib/posGrid.ts";
import type { Product } from "../lib/types.ts";

const product = (over: Partial<Product> & { id: number; name: string }): Product => ({
  barcode: `BC${over.id}`,
  nfsCode: `NFS-${String(over.id).padStart(3, "0")}`,
  sku: null,
  category: null,
  hsn: null,
  unit: "PCS",
  purchasePrice: 10,
  sellingPrice: 100,
  taxRate: 0,
  discountType: null,
  discountValue: 0,
  stock: 10,
  trackSerial: false,
  imageFile: null,
  warrantyMonths: 0,
  reorderPoint: 0,
  supplierId: null,
  createdAt: "",
  updatedAt: "",
  ...over,
});

const shirt = product({
  id: 1,
  name: "Cotton Shirt",
  category: "Clothing",
  sku: "SHIRT-1",
  sellingPrice: 1200,
  stock: 0,
  variants: [
    { id: 11, productId: 1, size: "L", color: "Red", customName: null, customValue: null, barcode: "V11", sellingPrice: 1300, stock: 2 },
    { id: 12, productId: 1, size: "M", color: "Red", customName: null, customValue: null, barcode: "V12", sellingPrice: null, stock: 3 },
  ],
});
const cap = product({ id: 2, name: "Cap", category: "clothing", sellingPrice: 500, stock: 0 });
const shoes = product({ id: 3, name: "Running Shoes", category: "Footwear", sellingPrice: 3000, stock: 20 });
const catalog = [shirt, cap, shoes];

test("prefs parse defensively and round-trip; keys are per user", () => {
  assert.deepEqual(parseGridPrefs(null), DEFAULT_GRID_PREFS);
  assert.deepEqual(parseGridPrefs("not json"), DEFAULT_GRID_PREFS);
  assert.deepEqual(parseGridPrefs('{"view":"wide","sort":"price-asc","inStockOnly":true,"tab":"recent"}'), {
    view: "grid",
    sort: "price-asc",
    inStockOnly: true,
    tab: "recent",
  });
  const prefs = { view: "list" as const, sort: "price-desc" as const, inStockOnly: true, tab: "favorites" as const };
  assert.deepEqual(parseGridPrefs(serializeGridPrefs(prefs)), prefs);
  assert.equal(gridStorageKey(7), "nfs-pos-grid:7");
  assert.equal(favoritesStorageKey(null), "nfs-pos-favorites:anon");
});

test("favorites parse/toggle dedupes and rejects junk", () => {
  assert.deepEqual(parseFavorites("[3,3,1,0,-2,\"x\"]"), [3, 1]);
  assert.deepEqual(parseFavorites("{}"), []);
  assert.deepEqual(toggleFavorite([1, 2], 3), [3, 1, 2]);
  assert.deepEqual(toggleFavorite([1, 2], 1), [2]);
});

test("display stock sums variants; stock state uses threshold/reorder point", () => {
  assert.equal(displayStock(shirt), 5);
  assert.equal(displayStock(shoes), 20);
  assert.equal(stockState(cap), "out");
  assert.equal(stockState(shirt, 5), "low");
  assert.equal(stockState(shoes, 5), "in");
  assert.equal(stockState(product({ id: 9, name: "X", stock: 8, reorderPoint: 10 }), 5), "low");
});

test("categories dedupe case-insensitively and sort", () => {
  assert.deepEqual(categoriesOf(catalog), ["Clothing", "Footwear"]);
  assert.deepEqual(categoriesOf([product({ id: 4, name: "No cat" })]), []);
});

test("search matches name/barcode/SKU/NFS/category/variant, all tokens required", () => {
  assert.equal(matchesQuery(shirt, "cotton"), true);
  assert.equal(matchesQuery(shirt, "BC1"), true);
  assert.equal(matchesQuery(shirt, "shirt-1"), true);
  assert.equal(matchesQuery(shirt, "NFS-001"), true);
  assert.equal(matchesQuery(shirt, "clothing red"), true);
  assert.equal(matchesQuery(shirt, "V11"), true);
  assert.equal(matchesQuery(shirt, "cotton shoes"), false);
  assert.equal(matchesQuery(shoes, ""), true);
  // Brand has no Product field today; a future API brand still matches.
  const branded = { ...shoes, brand: "Nike" } as Product;
  assert.equal(matchesQuery(branded, "nike"), true);
});

test("filter: category + in-stock + query combine; negative-stock shops keep out rows", () => {
  assert.deepEqual(filterProducts(catalog, { category: "CLOTHING" }).map((p) => p.id), [1, 2]);
  assert.deepEqual(filterProducts(catalog, { inStockOnly: true }).map((p) => p.id), [1, 3]);
  assert.deepEqual(
    filterProducts(catalog, { inStockOnly: true, allowNegativeStock: true }).map((p) => p.id),
    [1, 2, 3]
  );
  assert.deepEqual(filterProducts(catalog, { query: "red", category: "Footwear" }), []);
});

test("price sort uses lowest variant price; name/stock sorts are stable", () => {
  assert.equal(minPrice(shirt), 1200);
  assert.deepEqual(filterProducts(catalog, { sort: "price-asc" }).map((p) => p.id), [2, 1, 3]);
  assert.deepEqual(filterProducts(catalog, { sort: "price-desc" }).map((p) => p.id), [3, 1, 2]);
  assert.deepEqual(filterProducts(catalog, { sort: "name" }).map((p) => p.id), [2, 1, 3]);
  assert.deepEqual(filterProducts(catalog, { sort: "stock-desc" }).map((p) => p.id), [3, 1, 2]);
});

test("quick-access orderedIds restrict + rank; price sort overrides rank", () => {
  assert.deepEqual(filterProducts(catalog, { orderedIds: [3, 1] }).map((p) => p.id), [3, 1]);
  assert.deepEqual(filterProducts(catalog, { orderedIds: [3, 1], sort: "price-asc" }).map((p) => p.id), [1, 3]);
  assert.deepEqual(filterProducts(catalog, { orderedIds: [] }), []);
  assert.deepEqual(filterProducts(catalog, { orderedIds: [99, 2] }).map((p) => p.id), [2]);
});

test("quickAccessIds splits pos-search suggestions by matchKind", () => {
  assert.deepEqual(
    quickAccessIds([
      { id: 3, matchKind: "frequent" },
      { id: 1, matchKind: "frequent" },
      { id: 2, matchKind: "recent" },
      { id: 2, matchKind: "recent" },
      { id: 9 },
    ]),
    { recent: [2], frequent: [3, 1] }
  );
  assert.deepEqual(quickAccessIds(undefined), { recent: [], frequent: [] });
});

test("empty states are distinct: error / no-products / no-match / unavailable", () => {
  assert.equal(gridEmptyState({ isError: true, catalogCount: 0, resultCount: 0 }), "error");
  assert.equal(gridEmptyState({ isError: false, catalogCount: 0, resultCount: 0 }), "no-products");
  assert.equal(gridEmptyState({ isError: false, catalogCount: 5, resultCount: 0, query: "zzz" }), "no-match");
  assert.equal(
    gridEmptyState({ isError: false, catalogCount: 5, resultCount: 0, hasActiveFilter: true }),
    "unavailable"
  );
  assert.equal(gridEmptyState({ isError: true, catalogCount: 5, resultCount: 2 }), null);
});

test("responsive columns: 4/3/2/1 by container width, list is 1", () => {
  assert.equal(gridColumns(1200), 4);
  assert.equal(gridColumns(960), 4);
  assert.equal(gridColumns(959), 3);
  assert.equal(gridColumns(640), 3);
  assert.equal(gridColumns(639), 2);
  assert.equal(gridColumns(390), 2);
  assert.equal(gridColumns(339), 1);
  assert.equal(gridColumns(1200, "list"), 1);
  assert.equal(gridColumns(0), 2);
});

test("grid keyboard: arrows step card/row and clamp at edges", () => {
  assert.equal(nextGridIndex(0, "ArrowRight", 10, 4), 1);
  assert.equal(nextGridIndex(9, "ArrowRight", 10, 4), 9);
  assert.equal(nextGridIndex(0, "ArrowLeft", 10, 4), 0);
  assert.equal(nextGridIndex(1, "ArrowDown", 10, 4), 5);
  assert.equal(nextGridIndex(8, "ArrowDown", 10, 4), 8);
  assert.equal(nextGridIndex(5, "ArrowUp", 10, 4), 1);
  assert.equal(nextGridIndex(2, "ArrowUp", 10, 4), 2);
  assert.equal(nextGridIndex(3, "Home", 10, 4), 0);
  assert.equal(nextGridIndex(3, "End", 10, 4), 9);
  assert.equal(nextGridIndex(3, "Enter", 10, 4), 3);
  assert.equal(nextGridIndex(0, "ArrowRight", 0, 4), -1);
  // List view: Down moves one row.
  assert.equal(nextGridIndex(0, "ArrowDown", 10, 1), 1);
});

test("variant chips dedupe size/color and cap with extra count", () => {
  assert.deepEqual(variantChips(shirt), { chips: ["L", "Red", "M"], extra: 0 });
  const many = product({
    id: 5,
    name: "Many",
    variants: ["S", "M", "L", "XL", "XXL", "3XL", "4XL"].map((size, i) => ({
      id: 50 + i, productId: 5, size, color: null, customName: null, customValue: null,
      barcode: null, sellingPrice: null, stock: 1,
    })),
  });
  assert.deepEqual(variantChips(many), { chips: ["S", "M", "L", "XL", "XXL", "3XL"], extra: 1 });
  assert.deepEqual(variantChips(shoes), { chips: [], extra: 0 });
});

test("search ranking: exact code > name prefix > contains > variant > category (report 62)", () => {
  const exact = product({ id: 10, name: "Zebra", barcode: "shoe" });
  const prefix = product({ id: 11, name: "Shoe Rack" });
  const contains = product({ id: 12, name: "Running Shoe" });
  const variant = product({ id: 13, name: "Cap", variants: [{ id: 31, productId: 13, size: "shoe", color: null, customName: null, customValue: null, barcode: null, sellingPrice: null, stock: 1 }] });
  const category = product({ id: 14, name: "Socks", category: "Shoe care" });
  const rows = filterProducts([category, variant, contains, prefix, exact], { query: "shoe" });
  assert.deepEqual(rows.map((r) => r.id), [10, 11, 12, 13, 14]);
  assert.equal(searchRank(exact, "shoe"), 0);
  // Non-relevance sort still wins over ranking.
  assert.deepEqual(
    filterProducts([prefix, contains], { query: "shoe", sort: "name" }).map((r) => r.id),
    [12, 11]
  );
});

test("exactCodeMatch: barcode/SKU/NFS/variant barcode, case-insensitive (report 62)", () => {
  assert.equal(exactCodeMatch(catalog, "bc3")?.product.id, 3);
  assert.equal(exactCodeMatch(catalog, "SHIRT-1")?.product.id, 1);
  assert.equal(exactCodeMatch(catalog, "nfs-002")?.product.id, 2);
  const v = exactCodeMatch(catalog, "v11");
  assert.equal(v?.product.id, 1);
  assert.equal(v?.variant?.id, 11);
  assert.equal(exactCodeMatch(catalog, "shirt"), null);
  assert.equal(exactCodeMatch(catalog, ""), null);
});
