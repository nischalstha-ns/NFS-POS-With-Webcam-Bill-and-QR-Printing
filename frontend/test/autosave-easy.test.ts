import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBulkDraft, parseProductDraft, serializeBulkDraft, serializeProductDraft } from "../lib/drafts.ts";
import { emptyBulkRow } from "../lib/bulkEntry.ts";
import { COLOR_CHIPS, SIZE_CHIPS, colorDot, easyModeKey } from "../lib/easyMode.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");
const NOW = 1_800_000_000_000;

test("bulk draft survives serialize/parse; blank, corrupt and expired drafts rejected", () => {
  const rows = [{ ...emptyBulkRow(), name: "Kurti", sellingPrice: "1499" }, emptyBulkRow()];
  const parsed = parseBulkDraft(serializeBulkDraft(rows, NOW), NOW + 60_000);
  assert.equal(parsed?.rows[0].name, "Kurti");
  assert.equal(parseBulkDraft(serializeBulkDraft([emptyBulkRow()], NOW), NOW), null);
  assert.equal(parseBulkDraft("{broken", NOW), null);
  assert.equal(parseBulkDraft(serializeBulkDraft(rows, NOW), NOW + 8 * 24 * 3600 * 1000), null);
  assert.equal(parseBulkDraft(null, NOW), null);
});

test("product draft needs a name; round-trips values", () => {
  const parsed = parseProductDraft(serializeProductDraft({ name: "Saree", sellingPrice: 3500 }, NOW), NOW);
  assert.equal(parsed?.values.name, "Saree");
  assert.equal(parseProductDraft(serializeProductDraft({ name: "  " }, NOW), NOW), null);
});

test("easy mode chips: sizes, color dots, per-user key", () => {
  assert.ok(SIZE_CHIPS.includes("M") && SIZE_CHIPS.includes("Free"));
  assert.equal(colorDot("red"), "#dc2626");
  assert.equal(colorDot("UnknownColor"), null);
  assert.ok(COLOR_CHIPS.every((c) => c.dot.startsWith("#")));
  assert.equal(easyModeKey(7), "nfs-pos-easy-mode-7");
  assert.equal(easyModeKey(null), "nfs-pos-easy-mode");
});

test("autosave + easy mode wiring; POS cart draft already persisted", () => {
  const panel = read("components/BulkAddPanel.tsx");
  assert.match(panel, /saveBulkDraft/);
  assert.match(panel, /loadBulkDraft/);
  assert.match(panel, /easy\.draftFound/);
  assert.match(panel, /SIZE_CHIPS/);
  assert.match(panel, /COLOR_CHIPS/);
  const modal = read("components/ProductModal.tsx");
  assert.match(modal, /saveProductDraft/);
  assert.match(modal, /clearProductDraft/);
  const shell = read("components/AppShell.tsx");
  assert.match(shell, /EasyModeToggle/);
  const toggle = read("components/EasyModeToggle.tsx");
  // Easy Mode must never change the selected language (report 59).
  assert.doesNotMatch(toggle, /setLanguage/);
  const inv = read("app/(app)/inventory/page.tsx");
  assert.match(inv, /useEasyMode/);
  assert.match(inv, /colorDot/);
  // POS cart already auto-saves (verified, not rebuilt).
  assert.match(read("lib/cartDraft.ts"), /localStorage\.setItem\(CART_DRAFT_KEY/);
  const counts = ["en", "es", "ne"].map((l) => (read(`lib/locales/${l}.ts`).match(/":/g) ?? []).length);
  assert.equal(counts[0], counts[1]);
  assert.equal(counts[1], counts[2]);
  assert.ok(counts[0] >= 1936);
});
