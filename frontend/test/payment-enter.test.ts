import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decideCashEnter, fullPaidAmount } from "../lib/paymentEnter.ts";
import { settleBill } from "../lib/settle.ts";
import { en } from "../lib/locales/en.ts";
import { ne } from "../lib/locales/ne.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// Audit 57: cash "customer gave" — Enter with empty amount = full paid.

test("empty amount + Enter fills the grand total (full paid, change 0)", () => {
  for (const amountPaid of ["", "0", "0.00", ".", " "]) {
    assert.deepEqual(decideCashEnter({ amountPaid, collectTotal: 1250 }), {
      action: "full-paid",
      amountPaid: "1250",
      changeDue: 0,
    });
  }
  // The filled amount settles exactly: no shortfall, no change.
  const filled = decideCashEnter({ amountPaid: "", collectTotal: 1250 });
  const settled = settleBill({
    saleTotal: 1250, returnTotal: 0, creditAvail: 0, useCredit: false,
    dueToClear: 0, paymentMethod: "CASH",
    amountPaid: filled.action === "full-paid" ? filled.amountPaid : "",
  });
  assert.deepEqual([settled.shortNow, settled.changeDue], [0, 0]);
});

test("exact amount advances as typed with change 0", () => {
  assert.deepEqual(decideCashEnter({ amountPaid: "1250", collectTotal: 1250 }), {
    action: "advance",
    amountPaid: "1250",
    changeDue: 0,
  });
});

test("overpay advances with change calculated", () => {
  assert.deepEqual(decideCashEnter({ amountPaid: "2000", collectTotal: 1250 }), {
    action: "advance",
    amountPaid: "2000",
    changeDue: 750,
  });
});

test("underpay does not advance and reports the shortfall", () => {
  assert.deepEqual(decideCashEnter({ amountPaid: "1000", collectTotal: 1250 }), {
    action: "short",
    amountPaid: "1000",
    shortBy: 250,
  });
});

test("zero/refund total advances untouched (no forced amount)", () => {
  assert.equal(decideCashEnter({ amountPaid: "", collectTotal: 0 }).action, "advance-untouched");
  assert.equal(decideCashEnter({ amountPaid: "", collectTotal: -500 }).action, "advance-untouched");
});

test("foreign-currency cash: full paid fills tender amount, short compares converted", () => {
  // 1 USD = 133 NPR; Rs 1330 bill = 10 USD exactly.
  assert.equal(fullPaidAmount(1330, 133), "10");
  assert.deepEqual(decideCashEnter({ amountPaid: "", collectTotal: 1330, fxRate: 133 }), {
    action: "full-paid",
    amountPaid: "10",
    changeDue: 0,
  });
  assert.deepEqual(decideCashEnter({ amountPaid: "5", collectTotal: 1330, fxRate: 133 }), {
    action: "short",
    amountPaid: "5",
    shortBy: 665,
  });
  assert.equal(decideCashEnter({ amountPaid: "20", collectTotal: 1330, fxRate: 133 }).action, "advance");
});

test("POS page: one Enter fills full paid and advances; short blocks with message", () => {
  const page = read("app/(app)/pos/page.tsx");
  assert.ok(page.includes("decideCashEnter"), "advance/confirm use the decision helper");
  assert.ok(page.includes('decision.action === "full-paid"'), "empty amount fills full paid");
  assert.ok(page.includes("setAmountPaid(decision.amountPaid)"), "filled amount is stored");
  assert.ok(page.includes('decision.action === "short"'), "underpay is handled, not advanced");
  assert.ok(page.includes("pos.insufficientCash"), "shortfall message shown");
  // Review confirm safety net submits the filled amount in the same Enter.
  assert.ok(page.includes("finalizeSale(override)"), "review Enter submits filled amount");
  assert.ok(page.includes("effectiveAmountPaid"), "payload uses the filled amount");
  // Sidebar field: full-total placeholder + Enter advances.
  assert.ok(page.includes("amountPlaceholder="), "payment step gets full-total placeholder");
  assert.ok(page.includes("placeholder={payCurrency"), "sidebar field placeholder is the total");
});

test("payment step: customer-gave placeholder + Udharo option when short", () => {
  const step = read("components/pos/PaymentStep.tsx");
  assert.ok(step.includes("placeholder={p.amountPlaceholder}"));
  assert.ok(step.includes("pos.useUdharoForRest"), "short cash offers Udharo for the rest");
  assert.ok(step.includes("p.hasCustomer"), "Udharo option only with a customer");
});

test("review page: full paid shows paid = total, change 0, no missing-number dash", () => {
  const review = read("components/pos/PaymentReview.tsx");
  assert.ok(!review.includes('p.amountPaid ? p.money(Number(p.amountPaid) || 0) : "—"'),
    "old missing-number dash removed");
  assert.ok(review.includes("Number(p.amountPaid) > 0 ? Number(p.amountPaid) : p.collectTotal"),
    "empty amount displays as paid in full");
  assert.ok(review.includes('<Row label={t("pos.change")} value={p.money(p.changeDue)} strong />'),
    "change row always shown for cash (0 when full paid)");
});

test("labels say customer gave, hint explains empty Enter = full paid", () => {
  assert.equal(en["pos.amountReceived"], "Customer gave");
  assert.equal(ne["pos.amountReceived"], "ग्राहकले दिएको");
  assert.match(en["pos.amountReceivedHint"], /Leave empty and press Enter/);
  assert.match(en["pos.insufficientCash"], /Udharo/);
});
