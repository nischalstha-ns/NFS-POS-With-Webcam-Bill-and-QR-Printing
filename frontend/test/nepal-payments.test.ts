import { test } from "node:test";
import assert from "node:assert/strict";
import {
  nepalPaymentConfig,
  nepalPaymentConfigs,
  enabledNepalPayments,
  isNepalMethod,
  paymentQrSrc,
  NEPAL_FKEY,
  TENDER_FKEY,
  tenderMethodsFor,
  tenderMethodForFKey,
} from "../lib/nepalPayments.ts";
import { en } from "../lib/locales/en.ts";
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
  assert.deepEqual(NEPAL_FKEY, { ESEWA: "F3", FONEPAY: "F4", QR: "F5" });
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

test("POS tender list and shortcut map have no UPI", () => {
  assert.deepEqual(tenderMethodsFor(["ESEWA", "FONEPAY", "QR"]), [
    "CASH",
    "CARD",
    "ESEWA",
    "FONEPAY",
    "QR",
  ]);
  assert.deepEqual(tenderMethodsFor([]), ["CASH", "CARD"]);
  assert.deepEqual(
    tenderMethodsFor(enabledNepalPayments(settings).map((c) => c.method)),
    ["CASH", "CARD", "ESEWA", "QR"],
    "disabled FonePay is not offered"
  );
  assert.deepEqual(TENDER_FKEY, {
    CASH: "F2",
    ESEWA: "F3",
    FONEPAY: "F4",
    QR: "F5",
    CARD: "F6",
  });
  assert.ok(!("UPI" in TENDER_FKEY));
  assert.ok(!Object.values(TENDER_FKEY).includes("F7" as never));
  // F2 Cash, F3 eSewa, F4 FonePay, F5 QR, F6 Card; disabled Nepal = no-op.
  const enabled = enabledNepalPayments(settings).map((c) => c.method); // ESEWA, QR
  assert.equal(tenderMethodForFKey("F2", enabled), "CASH");
  assert.equal(tenderMethodForFKey("F3", enabled), "ESEWA");
  assert.equal(tenderMethodForFKey("F4", enabled), undefined, "FonePay disabled");
  assert.equal(tenderMethodForFKey("F5", enabled), "QR");
  assert.equal(tenderMethodForFKey("F6", enabled), "CARD");
  assert.equal(tenderMethodForFKey("F7", enabled), undefined);
  assert.equal(tenderMethodForFKey("F3", []), undefined, "eSewa disabled");
});

test("legacy UPI invoices still resolve their display label", () => {
  assert.equal(paymentMethodKey("UPI"), "payment.upi");
  assert.equal(en["payment.upi"], "UPI");
});

test("settle: UPI is no longer a valid split allocation", () => {
  const r = settleBill({
    ...base,
    paymentMethod: "SPLIT",
    payments: [{ method: "UPI", amount: 2000 }],
  });
  assert.equal(r.splitValid, false);
  assert.equal(r.splitTotal, 0);
});

test("cart draft with legacy UPI migrates safely", () => {
  const now = Date.now();
  const cart = [{ product: { id: 1, name: "Shoes", sellingPrice: 2000 }, quantity: 1 }];
  const draft = (paymentMethod: string, payments: unknown[]) =>
    parseCartDraft(JSON.stringify({ version: 1, savedAt: now, cart, paymentMethod, payments }), now);

  const single = draft("UPI", []);
  assert.equal(single?.paymentMethod, "CASH", "UPI method falls back to CASH");
  assert.deepEqual(single?.payments, []);

  const split = draft("SPLIT", [
    { method: "UPI", amount: 800 },
    { method: "CASH", amount: 1200 },
  ]);
  assert.equal(split?.paymentMethod, "SPLIT");
  assert.deepEqual(split?.payments, [{ method: "CASH", amount: 1200 }], "UPI allocation dropped");

  const onlyUpi = draft("SPLIT", [{ method: "UPI", amount: 2000 }]);
  assert.equal(onlyUpi?.paymentMethod, "CASH", "empty migrated split falls back to CASH");
  assert.deepEqual(onlyUpi?.payments, []);
});
