import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  METHOD_FKEY,
  PAYMENT_FKEYS,
  UDHARO_FKEY,
  paymentMethodForFKey,
  paymentMethodsFor,
  tenderMethodForFKey,
} from "../lib/nepalPayments.ts";
import { decideUdharoContinue, udharoDueDate, udharoState, DEFAULT_CREDIT_DUE_DAYS } from "../lib/udharo.ts";
import { settleBill } from "../lib/settle.ts";
import { paymentMethodKey } from "../lib/enumLabels.ts";
import { parseCartDraft, serializeCartDraft } from "../lib/cartDraft.ts";
import { en } from "../lib/locales/en.ts";
import { es } from "../lib/locales/es.ts";
import { ne } from "../lib/locales/ne.ts";

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("method list offers Udharo before Split, tenders unchanged", () => {
  assert.deepEqual(paymentMethodsFor(["ESEWA", "FONEPAY", "QR"]), [
    "CASH",
    "CARD",
    "ESEWA",
    "FONEPAY",
    "QR",
    "UDHARO",
    "SPLIT",
  ]);
  assert.deepEqual(paymentMethodsFor([]), ["CASH", "CARD", "UDHARO", "SPLIT"]);
});

test("F7 is the Udharo shortcut and conflicts with nothing", () => {
  assert.equal(UDHARO_FKEY, "F7");
  assert.equal(METHOD_FKEY.UDHARO, "F7");
  assert.equal(METHOD_FKEY.SPLIT, undefined);
  assert.deepEqual([...PAYMENT_FKEYS], ["F2", "F3", "F4", "F5", "F6", "F7"]);
  assert.equal(new Set(PAYMENT_FKEYS).size, PAYMENT_FKEYS.length);
  assert.equal(paymentMethodForFKey("F7", []), "UDHARO", "always available");
  assert.equal(paymentMethodForFKey("F2", []), "CASH");
  assert.equal(paymentMethodForFKey("F6", []), "CARD");
  assert.equal(paymentMethodForFKey("F3", []), undefined, "disabled eSewa no-ops");
  assert.equal(paymentMethodForFKey("F8", []), undefined);
  // Tender-only resolver stays tender-only (split allocations never UDHARO).
  assert.equal(tenderMethodForFKey("F7", ["ESEWA"]), undefined);
});

test("udharo validation: customer required, paid-now optional", () => {
  const noCustomer = udharoState({ collectTotal: 1000, amountPaid: "", hasCustomer: false });
  assert.equal(noCustomer.valid, false);
  assert.deepEqual(noCustomer.errors, ["customerRequired"]);
  assert.equal(noCustomer.due, 1000);

  const full = udharoState({ collectTotal: 1000, amountPaid: "", hasCustomer: true });
  assert.equal(full.valid, true);
  assert.equal(full.paidNow, 0);
  assert.equal(full.due, 1000);

  const partial = udharoState({ collectTotal: 1000, amountPaid: "400", hasCustomer: true });
  assert.equal(partial.valid, true);
  assert.equal(partial.paidNow, 400);
  assert.equal(partial.due, 600);

  const paidAll = udharoState({ collectTotal: 1000, amountPaid: 1000, hasCustomer: true });
  assert.equal(paidAll.due, 0);
  assert.equal(paidAll.valid, true);

  const over = udharoState({ collectTotal: 1000, amountPaid: "1200", hasCustomer: true });
  assert.equal(over.valid, false);
  assert.ok(over.errors.includes("overpaid"));
  assert.equal(over.overpaidBy, 200);
  assert.equal(over.due, 0);

  const junk = udharoState({ collectTotal: 1000, amountPaid: "-5", hasCustomer: true });
  assert.equal(junk.valid, false);
  assert.ok(junk.errors.includes("invalidAmount"));
});

test("credit limit is a warning with projected balance, not a client block", () => {
  const over = udharoState({
    collectTotal: 1000,
    amountPaid: "200",
    hasCustomer: true,
    existingDue: 4500,
    creditLimit: 5000,
  });
  assert.equal(over.projectedDue, 5300);
  assert.equal(over.overLimitBy, 300);
  assert.equal(over.valid, true, "server 409 is final; UI warns");

  const unlimited = udharoState({
    collectTotal: 1000,
    amountPaid: "",
    hasCustomer: true,
    existingDue: 99999,
    creditLimit: null,
  });
  assert.equal(unlimited.overLimitBy, 0);

  const noCredit = udharoState({
    collectTotal: 100,
    amountPaid: "",
    hasCustomer: true,
    existingDue: 0,
    creditLimit: 0,
  });
  assert.equal(noCredit.overLimitBy, 100);
});

test("due date uses customer terms, else 30-day default", () => {
  const from = new Date(2026, 11, 29); // 29 Dec 2026 local
  assert.equal(DEFAULT_CREDIT_DUE_DAYS, 30);
  assert.equal(udharoDueDate(null, from).days, 30);
  assert.equal(udharoDueDate(undefined, from).date.getTime(), new Date(2027, 0, 28).getTime());
  assert.equal(udharoDueDate(15, from).date.getTime(), new Date(2027, 0, 13).getTime());
  assert.equal(udharoDueDate(0, from).days, 0);
});

test("settle: UDHARO paid-now part tenders, rest is dueNow, no short/change", () => {
  const base = {
    saleTotal: 1000,
    returnTotal: 0,
    creditAvail: 0,
    useCredit: false,
    dueToClear: 0,
    paymentMethod: "UDHARO",
  };
  const full = settleBill({ ...base, amountPaid: "" });
  assert.equal(full.collectTotal, 1000);
  assert.equal(full.dueNow, 1000);
  assert.equal(full.shortNow, 0);
  assert.equal(full.changeDue, 0);

  const partial = settleBill({ ...base, amountPaid: "400" });
  assert.equal(partial.dueNow, 600);
  assert.equal(partial.tenderedCash, 400);
  assert.equal(partial.shortNow, 0);

  const over = settleBill({ ...base, amountPaid: "1500" });
  assert.equal(over.dueNow, 0);
  assert.equal(over.changeDue, 0, "overpaying udharo never becomes change");

  const cash = settleBill({ ...base, paymentMethod: "CASH", amountPaid: "400" });
  assert.equal(cash.dueNow, 0);
  assert.equal(cash.shortNow, 600, "cash shortfall behaviour unchanged");
});

test("UDHARO label resolves everywhere; locales at parity for new keys", () => {
  assert.equal(paymentMethodKey("UDHARO"), "payment.udharo");
  assert.equal(en["payment.udharo"], "Udharo / उधारो");
  const keys = [
    "payment.udharo",
    "pos.udharoNeedsCustomer",
    "pos.udharoAddCustomer",
    "pos.udharoForCustomer",
    "pos.udharoPaidNow",
    "pos.udharoPaidNowHint",
    "pos.udharoDue",
    "pos.udharoDueDate",
    "pos.udharoPaidNowMethod",
    "pos.udharoOverLimit",
    "pos.udharoOverpaid",
    "pos.udharoDuePart",
  ] as const;
  for (const k of keys) {
    assert.ok(en[k], `en ${k}`);
    assert.ok(es[k], `es ${k}`);
    assert.ok(ne[k], `ne ${k}`);
  }
  assert.ok(en["pos.keyboardHint"].includes("F7 Udharo"));
  assert.ok(en["pos.stepHint3"].includes("F2–F7"));
  assert.ok(en["pos.reviewHint"].includes("F2–F7"));
});

test("cart draft persists UDHARO method + paid-now part", () => {
  const cart = [{ product: { id: 1, name: "Shoes", sellingPrice: 2000 }, quantity: 1 }] as never;
  const raw = serializeCartDraft({
    cart,
    paymentMethod: "UDHARO",
    udharoAmountPaid: "500",
    udharoPaidMethod: "ESEWA",
  });
  const parsed = parseCartDraft(raw);
  assert.equal(parsed?.paymentMethod, "UDHARO");
  assert.equal(parsed?.udharoAmountPaid, "500");
  assert.equal(parsed?.udharoPaidMethod, "ESEWA");

  const legacy = parseCartDraft(
    JSON.stringify({ version: 1, savedAt: Date.now(), cart, paymentMethod: "UDHARO", payments: [] })
  );
  assert.equal(legacy?.paymentMethod, "UDHARO");
  assert.equal(legacy?.udharoAmountPaid, "");
  assert.equal(legacy?.udharoPaidMethod, "CASH", "paid-now tender defaults to Cash");
});

test("POS wiring: submit payload, F7 handlers, sales filter (source checks)", () => {
  const page = read("app/(app)/pos/page.tsx");
  assert.ok(page.includes("udharoPaidMethod"), "paid-now tender sent");
  assert.ok(page.includes('paymentMethod === "UDHARO"'), "UDHARO submit branch");
  assert.ok(page.includes("PAYMENT_FKEYS.includes(event.key)"), "F7 in keyboard handlers");
  assert.ok(page.includes("<UdharoPanel"), "sidebar panel");
  assert.ok(read("components/pos/PaymentStep.tsx").includes("<UdharoPanel"));
  assert.ok(read("components/pos/PaymentReview.tsx").includes('"UDHARO"'));
  assert.ok(read("app/(app)/sales/page.tsx").includes('"UDHARO"'), "sales filter");
});

test("udharo Continue: blank/partial advance, no customer blocks plainly (report 62)", () => {
  // Blank paid-now = full due, customer attached: Continue advances.
  assert.equal(
    decideUdharoContinue(udharoState({ collectTotal: 1000, amountPaid: "", hasCustomer: true })),
    "advance"
  );
  // Partial paid-now advances too.
  assert.equal(
    decideUdharoContinue(udharoState({ collectTotal: 1000, amountPaid: "400", hasCustomer: true })),
    "advance"
  );
  // No customer: block with message + focus, never a silent dead button.
  assert.equal(
    decideUdharoContinue(udharoState({ collectTotal: 1000, amountPaid: "", hasCustomer: false })),
    "need-customer"
  );
  assert.equal(
    decideUdharoContinue(udharoState({ collectTotal: 1000, amountPaid: "1200", hasCustomer: true })),
    "overpaid"
  );
  const page = read("app/(app)/pos/page.tsx");
  // Continue while a search query is typed ends the search, then advances
  // (ADVANCE is a no-op in PRODUCT_SEARCH — the dead-button root cause).
  assert.match(page, /state === "PRODUCT_SEARCH" && canFinalize/);
  assert.match(page, /decideUdharoContinue\(udharo\)/);
  assert.match(page, /focusCustomerPicker\(\)/);
});
