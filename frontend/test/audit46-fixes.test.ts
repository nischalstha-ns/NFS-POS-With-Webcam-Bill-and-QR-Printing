import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { qtyStep } from "../lib/posKeyboard.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

test("quantity arrows move by whole units (1, 2, 3…), never 0.001", () => {
  assert.equal(qtyStep(false), 1);
  assert.equal(qtyStep(true), 1);
  for (const rel of [
    "components/ProductModal.tsx",
    "components/VariantEditor.tsx",
    "components/StockAdjustModal.tsx",
    "app/(app)/pos/page.tsx",
    "app/(app)/purchasing/page.tsx",
    "app/(app)/branches/page.tsx",
  ]) {
    assert.ok(!read(rel).includes('step="0.001"'), `${rel} still has 0.001 step`);
  }
  assert.ok(read("components/ProductModal.tsx").includes("step={1}"));
});

test("product photo offers Take photo (camera) and Select from file", () => {
  const src = read("components/ProductImageField.tsx");
  assert.ok(src.includes("getUserMedia"), "camera capture missing");
  assert.ok(src.includes("productImage.takePhoto"));
  assert.ok(src.includes("productImage.selectFromFile"));
  assert.ok(src.includes("productImage.cameraUnavailable"), "graceful fallback missing");
  assert.ok(src.includes("compressImage"), "same compression path");
  assert.ok(!src.includes('capture="environment"'), "file picker must not force camera");
});

test("step indicator section removed from POS and overlays, flow kept", () => {
  for (const rel of ["app/(app)/pos/page.tsx", "components/pos/PaymentStep.tsx", "components/pos/PaymentReview.tsx"]) {
    assert.ok(!read(rel).includes("CheckoutSteps"), `${rel} still renders step indicator`);
  }
  // Enter step flow machinery untouched.
  assert.ok(read("lib/checkoutMachine.ts").includes("PAYMENT_METHOD"));
});

test("supplier name field labelled clearly with MRU ordering", () => {
  assert.ok(read("lib/locales/en.ts").includes('"productModal.supplier": "Supplier name"'));
  assert.ok(read("components/ProductModal.tsx").includes("orderByMru(list, prefs.mru.supplier"));
});

test("POS header cannot squeeze title; sidebar capped at laptop widths", () => {
  const pos = read("app/(app)/pos/page.tsx");
  // Title block never shrinks; sub-buttons sit right of it in the same
  // top title-bar row and wrap within their right-aligned group.
  assert.ok(pos.includes('data-testid="pos-header" className="flex flex-wrap items-center'));
  assert.ok(pos.includes('<div className="shrink-0">'));
  assert.ok(pos.includes("ml-auto flex min-w-0 flex-[1_1_20rem] flex-wrap items-center justify-end"));
  assert.ok(read("components/pos/CheckoutSidebar.tsx").includes("34vw"));
});
