// Audit 66 HIGH pagination: page merging (load-more accumulation),
// query params, and guards that the old silent caps stay gone.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { flattenPages, mergePage, pageParams, type Paginated } from "../lib/pagination.ts";

const page = (items: { id: number }[], p: number, total = 5): Paginated<{ id: number }> => ({
  items,
  total,
  page: p,
  limit: 2,
  hasMore: p * 2 < total,
  totalPages: Math.ceil(total / 2),
});

test("mergePage: page 1 replaces, later pages append deduped", () => {
  assert.deepEqual(mergePage([{ id: 9 }], page([{ id: 1 }, { id: 2 }], 1)).map((r) => r.id), [1, 2]);
  assert.deepEqual(
    mergePage([{ id: 1 }, { id: 2 }], page([{ id: 2 }, { id: 3 }], 2)).map((r) => r.id),
    [1, 2, 3]
  );
  assert.deepEqual(mergePage([{ id: 1 }], undefined).map((r) => r.id), [1]);
});

test("flattenPages: load-more accumulation reaches past one page", () => {
  const rows = flattenPages([page([{ id: 1 }, { id: 2 }], 1), page([{ id: 3 }, { id: 4 }], 2), page([{ id: 5 }], 3)]);
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4, 5]);
  assert.deepEqual(flattenPages(undefined), []);
});

test("pageParams: page/limit clamped into the query", () => {
  const params = pageParams(new URLSearchParams({ q: "shirt" }), 3, 48);
  assert.equal(params.get("q"), "shirt");
  assert.equal(params.get("page"), "3");
  assert.equal(params.get("limit"), "48");
});

test("no silent caps left in touched screens; showing/load-more wired", () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const grid = read("../components/pos/ProductGrid.tsx");
  assert.ok(!grid.includes('"/products?limit=2000"'), "grid must not load a capped catalog");
  assert.ok(grid.includes("useDebouncedValue"), "grid search is debounced");
  assert.ok(grid.includes("pagination.showing"), "grid shows Showing X of Y");
  assert.ok(grid.includes("fetchNextPage"), "grid load-more fetches next server page");
  for (const rel of [
    "../app/(app)/inventory/page.tsx",
    "../app/(app)/customers/page.tsx",
    "../app/(app)/udharo/page.tsx",
  ]) {
    const src = read(rel);
    assert.ok(src.includes("pagination.showing"), `${rel} shows Showing X of Y`);
    assert.ok(src.includes("pagination.loadMore"), `${rel} has Load more`);
    assert.ok(src.includes("fetchNextPage"), `${rel} pages from the server`);
  }
  const pos = read("../app/(app)/pos/page.tsx");
  assert.ok(!pos.includes('"/products?limit=2000"'), "held-cart resume must fetch by ids");
  assert.ok(pos.includes("pagination.showing"), "POS customer search shows its total");
  for (const loc of ["en", "es", "ne"]) {
    const src = read(`../lib/locales/${loc}.ts`);
    assert.ok(src.includes('"pagination.showing"'), `${loc} showing key`);
    assert.ok(src.includes('"pagination.loadMore"'), `${loc} loadMore key`);
  }
});
