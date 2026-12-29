// Nepal PAN/VAT billing (frontend mirror) + Codes QR sizing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  adToBs,
  fiscalYearOf,
  formatBs,
  isValidNepalPan,
  buyerDetailsError,
} from "../lib/nepalBilling.ts";
import { isValidPanFormat, isValidIndianPanFormat } from "../lib/masters.ts";
import {
  DEFAULT_LAYOUT,
  estimateQrMm,
  normalizeLayout,
  qrModuleMm,
  resolveQrSizeMm,
  validateLayout,
} from "../components/codes/logic.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

test("BS conversion matches backend anchors", () => {
  assert.deepEqual(adToBs(new Date(2026, 11, 29)), { year: 2083, month: 9, day: 14 });
  assert.deepEqual(adToBs(new Date(2024, 3, 13)), { year: 2081, month: 1, day: 1 });
  assert.deepEqual(adToBs(new Date(2026, 3, 14)), { year: 2083, month: 1, day: 1 });
  assert.equal(formatBs(adToBs(new Date(2026, 11, 29))), "2083-09-14");
  assert.equal(fiscalYearOf(new Date(2026, 6, 16))?.label, "2082/83");
  assert.equal(fiscalYearOf(new Date(2026, 6, 17))?.label, "2083/84");
  assert.equal(fiscalYearOf(new Date(2026, 11, 29))?.label, "2083/84");
});

test("Nepal PAN is 9 digits; Indian PAN kept separate", () => {
  assert.equal(isValidNepalPan("123456789"), true);
  assert.equal(isValidPanFormat("123456789"), true);
  assert.equal(isValidPanFormat("ABCDE1234F"), false);
  assert.equal(isValidIndianPanFormat("ABCDE1234F"), true);
  assert.equal(isValidNepalPan("12345678"), false);
});

test("VAT buyer-details rule mirrors the server", () => {
  const base = { vatRegistered: true, buyerName: "", buyerAddress: "", buyerPan: "" };
  assert.equal(buyerDetailsError({ ...base, total: 500 }), null);
  assert.equal(buyerDetailsError({ ...base, total: 10000 }), "fullInvoice");
  assert.equal(
    buyerDetailsError({ ...base, total: 11300, buyerName: "Buyer Co", buyerAddress: "Baneshwor", buyerPan: "987654321" }),
    null
  );
  assert.equal(
    buyerDetailsError({ ...base, total: 500, buyerName: "Buyer Co", buyerPan: "987654321" }),
    "panNeedsDetails"
  );
  assert.equal(buyerDetailsError({ ...base, total: 500, buyerPan: "123" }), "panInvalid");
  assert.equal(buyerDetailsError({ ...base, vatRegistered: false, total: 50000 }), null);
});

test("QR presets: default large beats old 38% cap; explicit mm; module size", () => {
  assert.equal(DEFAULT_LAYOUT.qrSizePreset, "large");
  assert.equal(DEFAULT_LAYOUT.qrSizeMm, 0);
  const inner = { innerWmm: 46, innerHmm: 26 }; // 50x30 label, 2mm padding
  const size = (preset: "small" | "medium" | "large" | "xlarge", qrSizeMm = 0) =>
    resolveQrSizeMm({ layout: { qrSizePreset: preset, qrSizeMm }, mode: "both", ...inner });
  assert.ok(Math.abs(size("small") - 13.8) < 0.01);
  assert.ok(Math.abs(size("medium") - 18.4) < 0.01);
  assert.ok(Math.abs(size("large") - 20.5) < 0.01);
  assert.ok(Math.abs(size("xlarge") - 24.5) < 0.01);
  assert.ok(size("large") > 46 * 0.38);
  assert.equal(size("large", 15), 15);
  assert.ok(qrModuleMm(size("large"), 7) >= 0.33);
  assert.ok(Math.abs(estimateQrMm(DEFAULT_LAYOUT, "both") - 20.5) < 0.01);
});

test("layout normalize preserves QR fields (template round-trip)", () => {
  const layout = normalizeLayout({ qrSizePreset: "xlarge", qrSizeMm: 22 });
  assert.equal(layout.qrSizePreset, "xlarge");
  assert.equal(layout.qrSizeMm, 22);
  assert.equal(normalizeLayout({}).qrSizePreset, "large");
  assert.equal(normalizeLayout({ qrSizePreset: "huge", qrSizeMm: 9999 }).qrSizePreset, "large");
  assert.equal(normalizeLayout({ qrSizeMm: 9999 }).qrSizeMm, 200);
});

test("validateLayout warns when QR module would be too small", () => {
  const tiny = { ...DEFAULT_LAYOUT, labelWidthMm: 30, labelHeightMm: 15, qrSizePreset: "small" as const };
  assert.ok(validateLayout(tiny, "both").includes("qrTooSmall"));
  assert.ok(!validateLayout(DEFAULT_LAYOUT, "both").includes("qrTooSmall"));
});

test("Nepal Billing settings tab + IRD caveat wired", () => {
  const page = read("app/(app)/settings/page.tsx");
  assert.ok(page.includes("NepalBillingTab"));
  const tab = read("app/(app)/settings/NepalBillingTab.tsx");
  assert.ok(tab.includes("settings.nepalBilling.irdNote"));
  assert.ok(tab.includes("useSaver"));
  const en = read("lib/locales/en.ts");
  assert.ok(en.includes("NOT IRD-approved/listed"));
  assert.ok(en.includes("CBMS is not connected"));
});

test("POS buyer fields + sales copy/cancel wired", () => {
  const pos = read("app/(app)/pos/page.tsx");
  assert.ok(pos.includes("buyerDetailsError"));
  assert.ok(pos.includes("customerPan"));
  const sales = read("app/(app)/sales/page.tsx");
  assert.ok(sales.includes("copy"));
  assert.ok(sales.includes("/cancel"));
  assert.ok(sales.includes("sales.cancelled"));
});
