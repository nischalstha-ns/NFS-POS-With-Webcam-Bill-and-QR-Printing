import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteSale, manualItemDiscount } from "../lib/quote.ts";
import { settleBill } from "../lib/settle.ts";
import {
  serializeCartDraft,
  parseCartDraft,
  hasDraftContent,
  CART_DRAFT_TTL_MS,
} from "../lib/cartDraft.ts";
import {
  ScanDetector,
  shouldIgnoreDuplicateScan,
  NO_SUFFIX_IDLE_MS,
  DUPLICATE_SCAN_WINDOW_MS,
} from "../lib/scanDetector.ts";
import { playScanFeedback, scanBeepEnabled } from "../lib/paymentSound.ts";
import type { CartItem, Product, ShopSettings } from "../lib/types.ts";

const product = (over: Partial<Product> = {}): Product =>
  ({
    id: 1,
    barcode: "111",
    nfsCode: null,
    sku: null,
    name: "Soap",
    category: null,
    hsn: null,
    unit: null,
    purchasePrice: 50,
    sellingPrice: 100,
    taxRate: 13,
    discountType: null,
    discountValue: 0,
    stock: 10,
    trackSerial: false,
    imageFile: null,
    warrantyMonths: 0,
    reorderPoint: 0,
    supplierId: null,
    createdAt: "",
    updatedAt: "",
    ...over,
  }) as Product;

const settings = (over: Partial<ShopSettings> = {}): ShopSettings =>
  ({ gstEnabled: true, loyaltyEnabled: false, pointValue: 0, pointsPerUnit: 0, ...over }) as ShopSettings;

const line = (over: Partial<CartItem> = {}): CartItem => ({ product: product(), quantity: 1, ...over });

// ---------- quote: per-line manual discount ----------

test("quote without item discounts is identical to the pre-existing engine", () => {
  const q = quoteSale({
    cart: [line({ quantity: 2 }), line({ product: product({ id: 2, sellingPrice: 50 }) })],
    discountType: "percent",
    discountValue: 10,
    pointsRedeemed: 0,
    settings: settings(),
  });
  assert.deepEqual(
    [q.subtotal, q.discountAmount, q.itemDiscountAmount, q.cartDiscountAmount, q.taxAmount, q.total],
    [250, 25, 0, 25, 25.89, 225]
  );
});

test("quote order: standing -> item -> cart (prorated) -> loyalty", () => {
  // Standing 10% on 100 = 90; item amount 9 off the line; cart 10% of 81 = 8.10.
  const q = quoteSale({
    cart: [line({ product: product({ discountType: "percent", discountValue: 10 }), discountType: "amount", discountValue: 9 })],
    discountType: "percent",
    discountValue: 10,
    pointsRedeemed: 0,
    settings: settings({ gstEnabled: false }),
  });
  assert.deepEqual([q.subtotal, q.itemDiscountAmount, q.cartDiscountAmount, q.discountAmount, q.total], [90, 9, 8.1, 17.1, 72.9]);
});

test("quote item percent applies to the line total; cart discount on the remainder", () => {
  const q = quoteSale({
    cart: [
      line({ quantity: 2, discountType: "percent", discountValue: 10 }), // 200 - 20
      line({ product: product({ id: 2, sellingPrice: 50 }) }), // 50
    ],
    discountType: "percent",
    discountValue: 10, // 10% of 230
    pointsRedeemed: 0,
    settings: settings({ gstEnabled: false }),
  });
  assert.deepEqual([q.subtotal, q.itemDiscountAmount, q.cartDiscountAmount, q.discountAmount, q.total], [250, 20, 23, 43, 207]);
});

test("manualItemDiscount clamps percent/amount and ignores junk", () => {
  assert.equal(manualItemDiscount(200, "percent", 150), 200);
  assert.equal(manualItemDiscount(200, "amount", 500), 200);
  assert.equal(manualItemDiscount(200, "amount", -5), 0);
  assert.equal(manualItemDiscount(200, null, 50), 0);
  assert.equal(manualItemDiscount(200, "percent", 0), 0);
  assert.equal(manualItemDiscount(0, "percent", 50), 0);
});

test("quote loyalty still applies after item+cart discounts", () => {
  const q = quoteSale({
    cart: [line({ discountType: "percent", discountValue: 10 })], // 100-10=90
    discountType: null,
    discountValue: 0,
    pointsRedeemed: 10, // 10 points x 1 = 10
    settings: settings({ gstEnabled: false, loyaltyEnabled: true, pointValue: 1, pointsPerUnit: 0.01 }),
  });
  assert.deepEqual([q.discountAmount, q.loyaltyDiscount, q.total, q.pointsEarned], [10, 10, 80, 0]);
});

// ---------- settle: split tender ----------

const base = {
  saleTotal: 100,
  returnTotal: 0,
  creditAvail: 0,
  useCredit: false,
  dueToClear: 0,
  paymentMethod: "SPLIT",
  amountPaid: "" as string | number,
};

test("split exact allocation settles with no change or shortfall", () => {
  const r = settleBill({ ...base, payments: [{ method: "CASH", amount: 60 }, { method: "ESEWA", amount: 40 }] });
  assert.deepEqual(
    [r.splitValid, r.splitTotal, r.splitRemaining, r.changeDue, r.shortNow, r.tenderedCash, r.amountAppliedToGoods],
    [true, 100, 0, 0, 0, 60, 100]
  );
});

test("split change comes only from cash over-tender", () => {
  const r = settleBill({ ...base, payments: [{ method: "CASH", amount: 80 }, { method: "ESEWA", amount: 40 }] });
  assert.deepEqual([r.splitValid, r.changeDue, r.splitRemaining], [true, 20, 0]);
});

test("split non-cash over the collect total is invalid and never becomes change", () => {
  const r = settleBill({ ...base, payments: [{ method: "ESEWA", amount: 120 }] });
  assert.deepEqual([r.splitValid, r.changeDue, r.splitRemaining], [false, 0, 0]);
});

test("split under-allocation leaves remaining/shortfall for due", () => {
  const r = settleBill({ ...base, payments: [{ method: "CASH", amount: 30 }, { method: "CARD", amount: 40 }] });
  assert.deepEqual([r.splitValid, r.splitTotal, r.splitRemaining, r.shortNow, r.changeDue], [true, 70, 30, 30, 0]);
});

test("split covers goods then old due, cash excess is change", () => {
  const r = settleBill({
    ...base,
    dueToClear: 40,
    payments: [{ method: "ESEWA", amount: 100 }, { method: "CASH", amount: 50 }],
  });
  assert.deepEqual([r.collectTotal, r.amountAppliedToGoods, r.duePaidFinal, r.changeDue, r.splitRemaining], [140, 100, 40, 10, 0]);
});

test("split on a gross-refund bill is invalid and allocations are ignored", () => {
  const r = settleBill({ ...base, saleTotal: 50, returnTotal: 80, payments: [{ method: "CASH", amount: 100 }] });
  assert.deepEqual([r.grossRefund, r.splitValid, r.tenderedCash, r.refundValue, r.changeDue], [30, false, 0, 30, 0]);
});

test("SPLIT with no allocations is invalid; bad methods/amounts are invalid", () => {
  const empty = settleBill({ ...base, payments: [] });
  assert.deepEqual([empty.splitValid, empty.splitTotal, empty.splitRemaining], [false, 0, 100]);
  const bad = settleBill({ ...base, payments: [{ method: "SPLIT", amount: 100 }] });
  assert.equal(bad.splitValid, false);
  const negative = settleBill({ ...base, payments: [{ method: "CASH", amount: -10 }, { method: "ESEWA", amount: 100 }] });
  assert.equal(negative.splitValid, false);
});

test("non-split settle outputs are unchanged, split fields vacuous", () => {
  const r = settleBill({ ...base, paymentMethod: "CASH", amountPaid: 150 });
  assert.deepEqual([r.changeDue, r.splitValid, r.splitTotal, r.splitRemaining], [50, true, 0, 100]);
  const esewa = settleBill({ ...base, paymentMethod: "ESEWA" });
  assert.deepEqual([esewa.tenderedCash, esewa.changeDue, esewa.shortNow], [100, 0, 0]);
});

// ---------- cart draft ----------

const draftInput = () => ({
  cart: [
    line({
      quantity: 2,
      discountType: "percent" as const,
      discountValue: 5,
      variant: { id: 7, productId: 1, size: "L", color: null, customName: null, customValue: null, barcode: "v1", sellingPrice: 110, stock: 3 },
    }),
  ],
  customerId: 42,
  customerName: "Asha",
  customerPhone: "9800000000",
  gstin: "27ABCDE1234F1Z5",
  discountType: "amount" as const,
  discountValue: 20,
  paymentMethod: "SPLIT" as const,
  amountPaid: 500,
  payments: [{ method: "CASH" as const, amount: 300 }, { method: "ESEWA" as const, amount: 200 }],
  returnLines: [{ invoiceItemId: 9, productId: 3, name: "Old", quantity: 1, refundAmount: 75 }],
  pointsRedeemed: 12,
  useCredit: true,
  refundMode: "CASH" as const,
});

test("cart draft round-trips cart/customer/discount/split/returns/points/gstin", () => {
  const now = 1_700_000_000_000;
  const parsed = parseCartDraft(serializeCartDraft(draftInput(), now), now + 1000);
  assert.ok(parsed);
  assert.equal(parsed.version, 1);
  assert.equal(parsed.savedAt, now);
  assert.equal(parsed.cart.length, 1);
  assert.equal(parsed.cart[0].variant?.id, 7);
  assert.equal(parsed.cart[0].discountValue, 5);
  assert.deepEqual(
    [parsed.customerId, parsed.customerName, parsed.customerPhone, parsed.gstin],
    [42, "Asha", "9800000000", "27ABCDE1234F1Z5"]
  );
  assert.deepEqual([parsed.discountType, parsed.discountValue, parsed.paymentMethod, parsed.amountPaid], ["amount", 20, "SPLIT", "500"]);
  assert.deepEqual(parsed.payments, draftInput().payments);
  assert.deepEqual(parsed.returnLines, draftInput().returnLines);
  assert.deepEqual([parsed.pointsRedeemed, parsed.useCredit, parsed.refundMode], [12, true, "CASH"]);
  assert.equal(hasDraftContent(parsed), true);
});

test("cart draft expires after 24h (boundary inclusive)", () => {
  const now = 1_700_000_000_000;
  const raw = serializeCartDraft(draftInput(), now);
  assert.ok(parseCartDraft(raw, now + CART_DRAFT_TTL_MS));
  assert.equal(parseCartDraft(raw, now + CART_DRAFT_TTL_MS + 1), null);
});

test("cart draft parse is corrupt-data safe", () => {
  const now = Date.now();
  assert.equal(parseCartDraft(null, now), null);
  assert.equal(parseCartDraft("", now), null);
  assert.equal(parseCartDraft("{not json", now), null);
  assert.equal(parseCartDraft("[]", now), null);
  assert.equal(parseCartDraft(JSON.stringify({ version: 99, savedAt: now, cart: [] }), now), null);
  assert.equal(parseCartDraft(JSON.stringify({ version: 1, cart: [] }), now), null); // no savedAt
  assert.equal(parseCartDraft(JSON.stringify({ version: 1, savedAt: now, cart: "x" }), now), null);
  // Every cart line invalid -> corrupt, not an empty bill.
  assert.equal(
    parseCartDraft(JSON.stringify({ version: 1, savedAt: now, cart: [{ quantity: 1 }] }), now),
    null
  );
});

test("cart draft drops invalid lines and normalizes fields", () => {
  const now = Date.now();
  const raw = JSON.stringify({
    version: 1,
    savedAt: now,
    cart: [line(), { product: { id: "x" }, quantity: 1 }, { product: product(), quantity: 0 }],
    paymentMethod: "BITCOIN",
    amountPaid: 250,
    payments: [{ method: "CASH", amount: 10 }, { method: "SPLIT", amount: 5 }, { method: "ESEWA", amount: -1 }],
    returnLines: [{ quantity: 1, refundAmount: 10 }, { quantity: 0, refundAmount: 10 }],
    pointsRedeemed: 3.9,
  });
  const parsed = parseCartDraft(raw, now);
  assert.ok(parsed);
  assert.equal(parsed.cart.length, 1);
  assert.equal(parsed.paymentMethod, "CASH");
  assert.equal(parsed.amountPaid, "250");
  assert.deepEqual(parsed.payments, [{ method: "CASH", amount: 10 }]);
  assert.equal(parsed.returnLines.length, 1);
  assert.equal(parsed.pointsRedeemed, 3);
  assert.equal(hasDraftContent(parseCartDraft(serializeCartDraft({ cart: [] }, now), now)), false);
});

// ---------- scan detector: no-suffix poll + duplicate guard ----------

function typeBurst(d: ScanDetector, text: string, t0: number, gap: number) {
  [...text].forEach((ch, i) => d.push({ key: ch, time: t0 + i * gap }));
  return t0 + (text.length - 1) * gap;
}

test("poll flushes a no-suffix scanner burst after the idle window", () => {
  const d = new ScanDetector();
  const last = typeBurst(d, "89012345", 1000, 8);
  assert.deepEqual(d.poll(last + NO_SUFFIX_IDLE_MS - 1), { kind: "none" });
  assert.deepEqual(d.poll(last + NO_SUFFIX_IDLE_MS), { kind: "scan", code: "89012345" });
  assert.equal(d.pending, "");
});

test("poll never flushes human typing or slower bursts", () => {
  const human = new ScanDetector();
  const lastHuman = typeBurst(human, "milk1234", 0, 90); // fast human
  assert.deepEqual(human.poll(lastHuman + 5000), { kind: "none" });

  const slow = new ScanDetector();
  const lastSlow = typeBurst(slow, "89012345", 0, 40); // suffix-scan speed, not no-suffix speed
  assert.deepEqual(slow.poll(lastSlow + 5000), { kind: "none" });

  const short = new ScanDetector();
  const lastShort = typeBurst(short, "123", 0, 5); // below NO_SUFFIX_MIN_LENGTH
  assert.deepEqual(short.poll(lastShort + 5000), { kind: "none" });
});

test("a late suffix Enter after a poll flush is swallowed, not a manual Enter", () => {
  const d = new ScanDetector();
  const last = typeBurst(d, "89012345", 0, 8);
  assert.equal(d.poll(last + 200).kind, "scan");
  assert.deepEqual(d.push({ key: "Enter", time: last + 300 }), { kind: "swallow" });
});

test("duplicate double-fire guard: same code inside the window only", () => {
  const last = { code: "89012345", time: 1000 };
  assert.equal(shouldIgnoreDuplicateScan("89012345", 1000 + DUPLICATE_SCAN_WINDOW_MS - 1, last), true);
  assert.equal(shouldIgnoreDuplicateScan("89012345", 1000 + DUPLICATE_SCAN_WINDOW_MS, last), false);
  assert.equal(shouldIgnoreDuplicateScan("89012345", 5000, last), false); // deliberate re-scan adds qty
  assert.equal(shouldIgnoreDuplicateScan("99999999", 1100, last), false);
  assert.equal(shouldIgnoreDuplicateScan("89012345", 900, last), false); // clock went backwards
  assert.equal(shouldIgnoreDuplicateScan("89012345", 1100, null), false);
  assert.equal(shouldIgnoreDuplicateScan("89012345", 1100, undefined), false);
});

test("scan beep defaults on and feedback never throws without audio/storage", () => {
  assert.equal(scanBeepEnabled(), true);
  assert.doesNotThrow(() => playScanFeedback(true));
  assert.doesNotThrow(() => playScanFeedback(false));
});
