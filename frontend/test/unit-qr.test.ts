// Unique unit QR (audit 64) frontend wiring: Codes tab, POS cart
// reservation/duplicate/remove, checkout payload, draft persistence.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serializeCartDraft, parseCartDraft } from "../lib/cartDraft.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("codes page has Unit QR tab with backfill/print/reconcile", () => {
  const page = read("../app/(app)/codes/page.tsx");
  assert.ok(page.includes('"units"'));
  assert.ok(page.includes("UnitCodesTab"));
  const tab = read("../components/codes/UnitCodesTab.tsx");
  for (const ep of ["/codes/units", "/codes/units/backfill-preview", "/codes/units/backfill", "/codes/units/print"]) {
    assert.ok(tab.includes(ep), ep);
  }
  assert.ok(tab.includes("mismatches"));
});

test("POS reserves unit in cart, blocks duplicate, sends unitCodes", () => {
  const pos = read("../app/(app)/pos/page.tsx");
  assert.ok(pos.includes("unitAlreadyInCart"));
  assert.ok(pos.includes("scannedUnit"));
  assert.ok(pos.includes("unitCodes: item.unitCodes"));
  assert.ok(pos.includes("unitRemoveHint"));
});

test("cart draft keeps unitCodes", () => {
  const draft = serializeCartDraft({
    cart: [{
      product: { id: 1, name: "Shirt", sellingPrice: 1000 } as never,
      quantity: 1,
      unitCodes: ["NFS-001-0007"],
    }],
  });
  const parsed = parseCartDraft(draft);
  assert.deepEqual(parsed?.cart[0].unitCodes, ["NFS-001-0007"]);
});
