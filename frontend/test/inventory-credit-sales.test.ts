// Area 3 frontend logic: inventory ops, credit, held carts, sales filters.
import test from "node:test";
import assert from "node:assert/strict";
import { deltaLabel, discrepancyOf, parseThreshold } from "../lib/inventoryOps.ts";
import { creditAvailable, isOverLimit, parseCreditLimit } from "../lib/credit.ts";
import { defaultHoldName, expiryLabel } from "../lib/heldCarts.ts";
import { activeFilterCount, emptySalesFilters, salesFilterQuery } from "../lib/salesFilters.ts";

test("inventory ops helpers", () => {
  assert.equal(deltaLabel(5), "+5");
  assert.equal(deltaLabel(-2), "-2");
  assert.equal(deltaLabel(0), "0");
  assert.equal(discrepancyOf(10, 8), -2);
  assert.equal(discrepancyOf(10, null), null);
  assert.equal(parseThreshold(""), null);
  assert.equal(parseThreshold("3"), 3);
  assert.equal(parseThreshold("-1"), undefined);
  assert.equal(parseThreshold("abc"), undefined);
});

test("credit helpers", () => {
  assert.equal(creditAvailable(null, 500), null);
  assert.equal(creditAvailable(1000, 400), 600);
  assert.equal(creditAvailable(1000, 1200), 0);
  assert.equal(isOverLimit(1000, 1000), false);
  assert.equal(isOverLimit(1000, 1001), true);
  assert.equal(isOverLimit(null, 99999), false);
  assert.equal(parseCreditLimit(""), null);
  assert.equal(parseCreditLimit("0"), 0);
  assert.equal(parseCreditLimit("-5"), undefined);
});

test("held cart helpers", () => {
  assert.equal(defaultHoldName("Ram"), "Ram");
  assert.match(defaultHoldName(""), /^Hold /);
  assert.equal(expiryLabel(new Date(Date.now() - 1000).toISOString()), "expired");
  assert.match(expiryLabel(new Date(Date.now() + 3 * 3600000).toISOString()), /expires in 3h/);
});

test("sales filters query", () => {
  const q = new URLSearchParams(
    salesFilterQuery({ ...emptySalesFilters, cashier: "Owner", payment: "ESEWA", dueOnly: true, from: "2026-01-01" })
  );
  assert.equal(q.get("cashier"), "Owner");
  assert.equal(q.get("payment"), "ESEWA");
  assert.equal(q.get("dueOnly"), "1");
  assert.equal(q.get("withTotals"), "1");
  assert.equal(q.get("invoice"), null);
  assert.equal(activeFilterCount({ ...emptySalesFilters, cashier: "Owner", dueOnly: true }), 2);
  assert.equal(activeFilterCount(emptySalesFilters), 0);
});
