import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  emptyBulkRow,
  matrixRows,
  nextRowDefaults,
  parsePaste,
  rowsToPayload,
  validateRows,
} from "../lib/bulkEntry.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

test("matrix: S/M/L x Red/Blue = 6 variant rows with prices carried", () => {
  const rows = matrixRows({
    name: "Cotton T-Shirt", category: "T-Shirts", supplier: "KTM Garments",
    sizes: "S, M, L", colors: "Red, Blue", purchasePrice: "450", sellingPrice: "999", stockEach: "10",
  });
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.map((r) => `${r.size}/${r.color}`), ["S/Red", "S/Blue", "M/Red", "M/Blue", "L/Red", "L/Blue"]);
  assert.ok(rows.every((r) => r.sellingPrice === "999" && r.stock === "10"));
});

test("next row defaults carry category/supplier/prices, fresh name/size/color", () => {
  const prev = { ...emptyBulkRow(), name: "Kurti", category: "Kurti", supplier: "S1", size: "M", color: "Pink", purchasePrice: "800", sellingPrice: "1499", stock: "4" };
  const next = nextRowDefaults(prev);
  assert.equal(next.name, "");
  assert.equal(next.size, "");
  assert.equal(next.category, "Kurti");
  assert.equal(next.supplier, "S1");
  assert.equal(next.sellingPrice, "1499");
  assert.equal(next.stock, "4");
});

test("paste from Sheets (tabs, header aliases mrp/qty) maps columns", () => {
  const parsed = parsePaste("name\tcategory\tsize\tcolor\tmrp\tqty\nSaree\tSaree\tFree\tMaroon\t3500\t12\nShawl\tShawl\t\tCream\t1200\t30");
  assert.equal(parsed.hadHeader, true);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].sellingPrice, "3500");
  assert.equal(parsed.rows[0].stock, "12");
  assert.equal(parsed.rows[1].color, "Cream");
  assert.ok(parsed.mapping.some((m) => m.header === "mrp" && m.column === "sellingPrice"));
});

test("paste without header is positional; CSV commas + quotes parse", () => {
  const tsv = parsePaste("Cap\tCaps\tSup\tFree\tBlack\t200\t450\t20");
  assert.equal(tsv.hadHeader, false);
  assert.equal(tsv.rows[0].name, "Cap");
  assert.equal(tsv.rows[0].sellingPrice, "450");
  const csv = parsePaste('name,category,mrp,qty\n"Kurti, embroidered",Kurti,1999,5');
  assert.equal(csv.rows[0].name, "Kurti, embroidered");
  assert.equal(csv.rows[0].stock, "5");
});

test("validation: errors highlighted, duplicate variant error, name warnings", () => {
  const rows = [
    { ...emptyBulkRow(), name: "Tee", size: "M", color: "Red", sellingPrice: "999" },
    { ...emptyBulkRow(), name: "Tee", size: "M", color: "Red", sellingPrice: "999" },
    { ...emptyBulkRow(), name: "NoPrice" },
    { ...emptyBulkRow(), name: "Old Item", sellingPrice: "100" },
    emptyBulkRow(),
  ];
  const issues = validateRows(rows, new Set(["old item"]));
  assert.ok(issues.some((i) => i.row === 2 && i.message === "duplicateVariant" && i.kind === "error"));
  assert.ok(issues.some((i) => i.row === 3 && i.message === "sellingPrice"));
  assert.ok(issues.some((i) => i.row === 4 && i.message === "existingName" && i.kind === "warning"));
  assert.ok(!issues.some((i) => i.row === 5));
  assert.equal(rowsToPayload(rows).length, 4);
});

test("bulk add panel + inventory wiring present; locale parity", () => {
  const panel = read("components/BulkAddPanel.tsx");
  assert.match(panel, /\/products\/bulk/);
  assert.match(panel, /Ctrl\+Enter|ctrlKey/);
  assert.match(panel, /matrixRows/);
  assert.match(panel, /parsePaste/);
  assert.match(panel, /href="\/codes"/);
  const inv = read("app/(app)/inventory/page.tsx");
  assert.match(inv, /BulkAddPanel/);
  assert.match(inv, /bulk-edit/);
  assert.match(inv, /lowStockOnly/);
  const counts = ["en", "es", "ne"].map((l) => (read(`lib/locales/${l}.ts`).match(/":/g) ?? []).length);
  assert.equal(counts[0], counts[1]);
  assert.equal(counts[1], counts[2]);
  assert.ok(counts[0] >= 1920);
});
