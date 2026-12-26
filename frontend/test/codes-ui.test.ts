import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_LAYOUT,
  computeGrid,
  expandLabels,
  inchToMm,
  isActiveJob,
  jobSignature,
  mmToInch,
  normalizeBridge,
  normalizeCodeRow,
  normalizeHistory,
  normalizeJob,
  normalizeLayout,
  normalizePaged,
  normalizePrinter,
  normalizeSettings,
  normalizeTemplate,
  pageSizeMm,
  selectionTotals,
  validateLayout,
  type SelectedProduct,
} from "../components/codes/logic.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

const item = (productId: number, copies: number): SelectedProduct => ({
  productId,
  nfsCode: `NFS-00${productId}`,
  name: `Product ${productId}`,
  sku: null,
  barcode: null,
  imageFile: null,
  price: null,
  variant: null,
  copies,
  barcodeOn: true,
  qrOn: true,
});

test("grid: A4 with 50x30 labels, 10mm margins, 3mm gaps fits 3x8", () => {
  const grid = computeGrid(DEFAULT_LAYOUT);
  assert.equal(grid.columns, 3);
  assert.equal(grid.rows, 8);
  assert.equal(grid.labelsPerPage, 24);
});

test("grid: explicit columns/rows cap the fit, never exceed it", () => {
  assert.equal(computeGrid({ ...DEFAULT_LAYOUT, columns: 2 }).columns, 2);
  const over = computeGrid({ ...DEFAULT_LAYOUT, columns: 99, rows: 99 });
  assert.equal(over.columns, 3);
  assert.equal(over.rows, 8);
});

test("page size: orientation swaps a portrait paper to landscape", () => {
  assert.deepEqual(pageSizeMm(DEFAULT_LAYOUT), { widthMm: 210, heightMm: 297 });
  assert.deepEqual(pageSizeMm({ ...DEFAULT_LAYOUT, orientation: "landscape" }), { widthMm: 297, heightMm: 210 });
});

test("validateLayout: oversized label, huge margins, tiny QR+barcode label", () => {
  assert.ok(validateLayout({ ...DEFAULT_LAYOUT, labelWidthMm: 500 }).includes("labelTooWide"));
  assert.ok(validateLayout({ ...DEFAULT_LAYOUT, marginLeftMm: 150, marginRightMm: 150 }).includes("marginsTooLarge"));
  assert.ok(
    validateLayout({ ...DEFAULT_LAYOUT, labelWidthMm: 30, labelHeightMm: 15 }, "both").includes("smallLabel")
  );
  assert.deepEqual(validateLayout(DEFAULT_LAYOUT, "both"), []);
  assert.ok(validateLayout({ ...DEFAULT_LAYOUT, labelWidthMm: 0 }).includes("invalidSize"));
});

test("units: mm/inch round-trip", () => {
  assert.equal(mmToInch(25.4), 1);
  assert.equal(inchToMm(1), 25.4);
  assert.ok(Math.abs(inchToMm(mmToInch(50)) - 50) < 1e-9);
});

test("selection totals and label expansion honour copies", () => {
  const items = [item(1, 3), item(2, 0), item(3, 2)];
  assert.deepEqual(selectionTotals(items, 24), { unique: 3, labels: 5, pages: 1 });
  assert.deepEqual(selectionTotals([item(1, 25)], 24), { unique: 1, labels: 25, pages: 2 });
  assert.equal(expandLabels(items).length, 5);
  assert.equal(selectionTotals(items, 0).pages, 0);
});

test("normalizeLayout: fills defaults, rejects bad paper/rotation, keeps contract fields", () => {
  const layout = normalizeLayout({ paper: "nope", rotation: 45, labelWidthMm: 40, show: { price: false } });
  assert.equal(layout.paper, "A4");
  assert.equal(layout.rotation, 0);
  assert.equal(layout.labelWidthMm, 40);
  assert.equal(layout.show.price, false);
  assert.equal(layout.show.name, true);
  assert.equal(layout.scale100, true);
  assert.equal(normalizeLayout(null).paperWidthMm, 210);
});

test("normalizePaged: accepts items/products/jobs envelopes and bare arrays", () => {
  const byItems = normalizePaged({ items: [{ id: 1 }], total: 40, page: 2, pageSize: 25 }, (r) => r.id);
  assert.deepEqual(byItems, { items: [1], total: 40, page: 2, pageSize: 25, totalPages: 2 });
  const byProducts = normalizePaged({ products: [{ id: 2 }], total: 1 }, (r) => r.id);
  assert.deepEqual(byProducts.items, [2]);
  const bare = normalizePaged([{ id: 3 }], (r) => r.id);
  assert.equal(bare.total, 1);
  assert.deepEqual(normalizePaged(undefined, (r) => r).items, []);
});

test("normalizeCodeRow: product fields, entry id, nested product", () => {
  const row = normalizeCodeRow({
    id: 7,
    productId: 42,
    nfsCode: "NFS-042",
    name: "Shoes",
    sku: "SH-1",
    barcode: "2012345678901",
    imageFile: "shoes.jpg",
    status: "ACTIVE",
    lastPrintedAt: "2026-12-25T10:00:00Z",
    codes: [{ id: 9, type: "QR", value: "NFS-042", status: "ACTIVE", isPrimary: true }],
  });
  assert.equal(row.productId, 42);
  assert.equal(row.entryId, 7);
  assert.equal(row.imageFile, "shoes.jpg");
  assert.equal(row.codes[0].type, "QR");
  const legacy = normalizeCodeRow({ id: 5, nfsCode: "NFS-005", name: "Hat", barcode: "123", sku: null });
  assert.equal(legacy.productId, 5);
  assert.equal(legacy.entryId, null);
});

test("normalizeJob / isActiveJob: nested job, progress, active statuses", () => {
  const job = normalizeJob({ job: { id: 11, status: "printing", progress: 40, output: "bridge", printerKey: "lp1" } });
  assert.equal(job.id, 11);
  assert.equal(job.status, "PRINTING");
  assert.equal(job.progress, 40);
  assert.equal(isActiveJob("PRINTING"), true);
  assert.equal(isActiveJob("PAUSED"), true);
  assert.equal(isActiveJob("COMPLETED"), false);
  assert.equal(isActiveJob("FAILED"), false);
});

test("normalizeHistory / printer / bridge / template / settings", () => {
  const h = normalizeHistory({ id: 1, action: "PRINTED", productName: "Shoes", printJobId: 11, createdBy: "admin" });
  assert.equal(h.printJobId, 11);
  assert.equal(h.createdBy, "admin");

  const p = normalizePrinter({ key: "lp1", name: "Label printer", capabilitiesJson: '{"color":true,"duplex":false}' });
  assert.deepEqual(p.capabilities, ["color"]);
  assert.equal(p.model, null); // unknown stays unknown, never invented

  assert.equal(normalizeBridge({ connected: true, version: "1.0" }).connected, true);
  assert.equal(normalizeBridge({ status: "offline" }).connected, false);
  assert.equal(normalizeBridge(undefined).connected, false);

  const tpl = normalizeTemplate({ id: 3, name: "Shelf", layoutJson: JSON.stringify({ paper: "A5", labelWidthMm: 40 }) });
  assert.equal(tpl.layout.paper, "A5");
  assert.equal(tpl.layout.labelWidthMm, 40);

  const settings = normalizeSettings({ qr: { includeNfs: true, includePrice: true }, bridgeUrl: "http://127.0.0.1:9123", bridgeTokenSet: true });
  assert.equal(settings.qr.includePrice, true);
  assert.equal(settings.bridgeTokenSet, true);
  const fallback = normalizeSettings({});
  assert.equal(fallback.qr.includeNfs, true);
});

test("jobSignature: same payload same signature (idempotency-key reuse on retry)", () => {
  const payload = { items: [{ productId: 1, copies: 2 }], mode: "both", output: "pdf" };
  assert.equal(jobSignature(payload), jobSignature(JSON.parse(JSON.stringify(payload))));
  assert.notEqual(jobSignature(payload), jobSignature({ ...payload, output: "bridge" }));
});

test("i18n parity: en/es/ne have identical key sets and codes.* is translated", () => {
  const keysOf = (rel: string) => new Set([...read(rel).matchAll(/^ {2}"([^"]+)":/gm)].map((m) => m[1]));
  const en = keysOf("lib/locales/en.ts");
  const es = keysOf("lib/locales/es.ts");
  const ne = keysOf("lib/locales/ne.ts");
  assert.deepEqual([...es].sort(), [...en].sort());
  assert.deepEqual([...ne].sort(), [...en].sort());
  const codesKeys = [...en].filter((k) => k.startsWith("codes."));
  assert.ok(codesKeys.length > 250, `expected 250+ codes.* keys, got ${codesKeys.length}`);
  for (const key of ["codes.tabOverview", "codes.tabPrint", "codes.bridgeRequired", "codes.warnSmallLabel"]) {
    assert.ok(en.has(key) && es.has(key) && ne.has(key), key);
  }
});

test("static: page wires all seven tabs and keeps the reserve QR card", () => {
  const page = read("app/(app)/codes/page.tsx");
  for (const tab of ["overview", "all", "print", "queue", "history", "printers", "templates"]) {
    assert.ok(page.includes(`id: "${tab}"`), tab);
  }
  assert.ok(page.includes("nfs-codes-selection-v1"), "selection persists in localStorage");
  assert.ok(read("components/codes/OverviewTab.tsx").includes("CodesNfsQr"));
});

test("static: components call the frozen contract endpoints", () => {
  const all = [
    "components/codes/OverviewTab.tsx",
    "components/codes/AllCodesTab.tsx",
    "components/codes/PrintCenterTab.tsx",
    "components/codes/QueueTab.tsx",
    "components/codes/HistoryTab.tsx",
    "components/codes/PrintersTab.tsx",
    "components/codes/TemplatesTab.tsx",
  ]
    .map(read)
    .join("\n");
  for (const endpoint of [
    "/codes/overview",
    "/codes/list?",
    "/codes/validate",
    "/regenerate",
    "/codes/history?",
    "/codes/history/export.csv",
    "/codes/settings",
    "/codes/templates",
    "/codes/jobs",
    "/pdf",
    "/reprint",
    "/codes/calibration.pdf",
    "/codes/bridge/status",
    "/codes/printers",
    "/codes/printers/test",
    "/codes/printers/sample",
    "crypto.randomUUID()",
    "idempotencyKey",
    "@media print",
  ]) {
    assert.ok(all.includes(endpoint), endpoint);
  }
});

test("static: top-right Generate NFS code reserves a code and shows its QR in a dialog", () => {
  const page = read("app/(app)/codes/page.tsx");
  // Reserves via the admin-only endpoint (assignable in ProductModal's
  // picker); the old allocate-only endpoint must not come back.
  assert.match(page, /api\.post<\{ nfsCode: string \}>\("\/codes\/reserve", \{\}\)/);
  assert.ok(!page.includes("/codes/generate"), "allocate-only endpoint leaves the code unassignable");
  // QR rendered prominently in the shared Modal (Esc/backdrop/focus trap),
  // with the code text, reserved hint, and Generate another / Close.
  assert.ok(page.includes('<BarcodeCanvas value={reservedCode} format="QR"'), "QR canvas for the reserved code");
  assert.ok(page.includes("<Modal"), "dialog");
  for (const key of ["codesQr.title", "codesQr.hint", "codesQr.generateAnother", "codesQr.generating", "codesQr.failed", "common.close"]) {
    assert.ok(page.includes(`t("${key}")`), key);
  }
  // Focus returns to the top-right button on close.
  assert.ok(page.includes("generateBtnRef.current?.focus()"), "focus returns to generate button");
  // New keys exist in all three locales (parity test above covers the sets).
  for (const rel of ["lib/locales/en.ts", "lib/locales/es.ts", "lib/locales/ne.ts"]) {
    const locale = read(rel);
    assert.ok(locale.includes('"codesQr.generateAnother":'), rel);
    assert.ok(locale.includes('"codesQr.generating":'), rel);
  }
});
