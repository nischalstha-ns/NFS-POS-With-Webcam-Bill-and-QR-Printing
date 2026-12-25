import { test } from "node:test";
import assert from "node:assert/strict";
import {
  nepalPaymentConfig,
  nepalPaymentConfigs,
  enabledNepalPayments,
  isNepalMethod,
  paymentQrSrc,
  NEPAL_FKEY,
} from "../lib/nepalPayments.ts";
import { settleBill } from "../lib/settle.ts";
import { serializeCartDraft, parseCartDraft } from "../lib/cartDraft.ts";
import { paymentMethodKey } from "../lib/enumLabels.ts";
import type { ShopSettings } from "../lib/types.ts";

const settings = {
  esewaEnabled: true,
  esewaLabel: "",
  esewaAccountId: "9808548593",
  esewaMerchantName: "Nischal Fancy Store",
  esewaQrFile: "a".repeat(32) + ".png",
  esewaInstructions: "Remarks: bill number",
  fonepayEnabled: false,
  fonepayLabel: null,
  fonepayAccountId: null,
  fonepayMerchantName: null,
  fonepayQrFile: null,
  fonepayInstructions: null,
  qrEnabled: true,
  qrLabel: "Bank QR",
  qrAccountId: "0123456789",
  qrMerchantName: null,
  qrQrFile: null,
  qrInstructions: null,
} as unknown as ShopSettings;

test("nepal config: defaults, admin label, enabled-only availability", () => {
  const esewa = nepalPaymentConfig(settings, "ESEWA");
  assert.equal(esewa.label, "eSewa");
  assert.equal(esewa.accountId, "9808548593");
  assert.equal(esewa.merchantName, "Nischal Fancy Store");
  assert.equal(nepalPaymentConfig(settings, "QR").label, "Bank QR");
  assert.deepEqual(
    enabledNepalPayments(settings).map((c) => c.method),
    ["ESEWA", "QR"],
    "disabled FonePay is hidden from POS"
  );
  assert.deepEqual(enabledNepalPayments(null), []);
  assert.deepEqual(enabledNepalPayments(undefined), []);
  assert.equal(nepalPaymentConfigs(null).length, 3);
  assert.ok(nepalPaymentConfigs(null).every((c) => !c.enabled && !c.qrFile));
  assert.equal(isNepalMethod("ESEWA"), true);
  assert.equal(isNepalMethod("CASH"), false);
  assert.equal(paymentQrSrc(esewa.qrFile), `/api/settings/payment-qr/${esewa.qrFile}`);
  assert.equal(paymentQrSrc(null), null);
  assert.deepEqual(NEPAL_FKEY, { ESEWA: "F5", FONEPAY: "F6", QR: "F7" });
});

test("enum labels cover Nepal methods", () => {
  assert.equal(paymentMethodKey("ESEWA"), "payment.esewa");
  assert.equal(paymentMethodKey("FONEPAY"), "payment.fonepay");
  assert.equal(paymentMethodKey("QR"), "payment.qr");
});

const base = {
  saleTotal: 2000,
  returnTotal: 0,
  creditAvail: 0,
  useCredit: false,
  dueToClear: 0,
  amountPaid: "" as string | number,
};

test("settle: eSewa single method is paid in full, no change", () => {
  const r = settleBill({ ...base, paymentMethod: "ESEWA" });
  assert.deepEqual([r.tenderedCash, r.changeDue, r.shortNow, r.collectTotal], [2000, 0, 0, 2000]);
});

test("settle: split cash + eSewa, change only from cash, overpay invalid", () => {
  const ok = settleBill({
    ...base,
    paymentMethod: "SPLIT",
    payments: [
      { method: "ESEWA", amount: 1200 },
      { method: "CASH", amount: 1000 },
    ],
  });
  assert.equal(ok.splitValid, true);
  assert.equal(ok.changeDue, 200);
  assert.equal(ok.splitRemaining, 0);

  const over = settleBill({
    ...base,
    paymentMethod: "SPLIT",
    payments: [{ method: "FONEPAY", amount: 2001 }],
  });
  assert.equal(over.splitValid, false, "non-cash Nepal allocation may not exceed collect total");
  assert.equal(over.changeDue, 0);

  const short = settleBill({
    ...base,
    paymentMethod: "SPLIT",
    payments: [
      { method: "QR", amount: 500 },
      { method: "CASH", amount: 500 },
    ],
  });
  assert.equal(short.splitRemaining, 1000);
});

test("cart draft round-trips Nepal method and split allocations", () => {
  const cart = [
    {
      product: { id: 1, name: "Shoes", sellingPrice: 2000 },
      quantity: 1,
    },
  ] as never;
  const single = parseCartDraft(
    serializeCartDraft({ cart, paymentMethod: "ESEWA", payments: [] })
  );
  assert.equal(single?.paymentMethod, "ESEWA");

  const split = parseCartDraft(
    serializeCartDraft({
      cart,
      paymentMethod: "SPLIT",
      payments: [
        { method: "ESEWA", amount: 1200 },
        { method: "CASH", amount: 800 },
      ],
    })
  );
  assert.deepEqual(split?.payments, [
    { method: "ESEWA", amount: 1200 },
    { method: "CASH", amount: 800 },
  ]);
});
