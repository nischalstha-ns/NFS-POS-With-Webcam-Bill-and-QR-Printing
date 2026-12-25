// Nepal payment methods (eSewa, FonePay, generic bank/QR) — admin-configured
// in Settings > Payments, shown at POS checkout as a merchant QR + account
// details the customer pays from their own app. There is NO gateway API:
// the cashier confirms receipt manually, exactly like UPI. These are public
// merchant identifiers (QR image / phone / merchant name), never secrets.
//
// Config lives as columns on the single ShopSettings row, prefixed per
// method (esewaEnabled, esewaLabel, ...). This module is the one place that
// maps method -> column prefix, so routes/checkout/frontend mirrors agree.

const { httpError } = require('./http');

const NEPAL_METHODS = [
  { method: 'ESEWA', prefix: 'esewa', defaultLabel: 'eSewa' },
  { method: 'FONEPAY', prefix: 'fonepay', defaultLabel: 'FonePay' },
  { method: 'QR', prefix: 'qr', defaultLabel: 'QR Payment' },
];

const NEPAL_METHOD_SET = new Set(NEPAL_METHODS.map((m) => m.method));
const isNepalMethod = (method) => NEPAL_METHOD_SET.has(method);

// Every tender method a POS checkout may record. SPLIT is a summary value,
// never an allocation.
const TENDER_METHODS = ['CASH', 'UPI', 'CARD', 'ESEWA', 'FONEPAY', 'QR'];

// Human label for receipts/PDFs (stored values stay uppercase codes).
const METHOD_LABELS = {
  CASH: 'Cash',
  UPI: 'UPI',
  CARD: 'Card',
  ESEWA: 'eSewa',
  FONEPAY: 'FonePay',
  QR: 'QR Payment',
  SPLIT: 'Split',
  CREDIT: 'Store Credit',
  DUE_ADJUST: 'Due Adjust',
};
const paymentMethodLabel = (method) => METHOD_LABELS[method] || method;

// Config for one method from a ShopSettings row (or null settings).
function nepalPaymentConfig(settings, method) {
  const meta = NEPAL_METHODS.find((m) => m.method === method);
  if (!meta) return null;
  const p = meta.prefix;
  const label = settings?.[`${p}Label`]?.trim();
  return {
    method,
    enabled: Boolean(settings?.[`${p}Enabled`]),
    label: label || meta.defaultLabel,
    accountId: settings?.[`${p}AccountId`] || '',
    merchantName: settings?.[`${p}MerchantName`] || '',
    qrFile: settings?.[`${p}QrFile`] || null,
    instructions: settings?.[`${p}Instructions`] || '',
  };
}

// All three configs, in display order.
const nepalPaymentConfigs = (settings) => NEPAL_METHODS.map((m) => nepalPaymentConfig(settings, m.method));

// Enabled methods only — what POS may offer.
const enabledNepalMethods = (settings) => nepalPaymentConfigs(settings).filter((c) => c.enabled);

// Checkout guard: a Nepal method may only be recorded when the admin has
// enabled it. Prevents a stale/modified client booking eSewa sales the shop
// never configured. Throws 400 naming the method.
function assertNepalMethodsEnabled(settings, methods) {
  for (const method of methods || []) {
    if (!isNepalMethod(method)) continue;
    if (!nepalPaymentConfig(settings, method)?.enabled) {
      throw httpError(`${paymentMethodLabel(method)} is not enabled in Settings > Payments`, 400);
    }
  }
}

module.exports = {
  NEPAL_METHODS,
  TENDER_METHODS,
  isNepalMethod,
  paymentMethodLabel,
  nepalPaymentConfig,
  nepalPaymentConfigs,
  enabledNepalMethods,
  assertNepalMethodsEnabled,
};
