// Nepal payment methods (eSewa, FonePay, generic bank/QR) — admin-configured
// in Settings > Payments, shown at POS checkout as a merchant QR + account
// details the customer pays from their own app. There is NO gateway API:
// the cashier confirms receipt manually. These are public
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

// Every tender method a new sale may record (POS checkout, external bills,
// MCP bills, order hand-over, refunds). SPLIT is a summary value on the
// invoice, never an allocation. UPI is deliberately absent: it was removed
// as a tender method, so any new-sale request naming it is rejected (400).
// Historical invoices/payments/refunds may still carry UPI — see the legacy
// label below, which keeps those records readable.
const TENDER_METHODS = ['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR'];

// UDHARO (credit / buy-now-pay-later) is an explicit POS checkout choice,
// but it is NOT a tender: no money is received for the due portion, so it
// must never appear in split allocations, refunds, external/MCP bills or
// order hand-over (all of which take TENDER_METHODS), and day-end/report
// collected totals must never count it as cash/card/etc. An udharo invoice
// stores paymentMethod='UDHARO'; any portion paid now is recorded as an
// InvoicePayment row under its real tender (checkout's udharoPaidMethod).
const UDHARO_METHOD = 'UDHARO';
const CHECKOUT_PAYMENT_METHODS = [...TENDER_METHODS, UDHARO_METHOD];
const isUdharoMethod = (method) => method === UDHARO_METHOD;

// Human label for receipts/PDFs (stored values stay uppercase codes).
const METHOD_LABELS = {
  CASH: 'Cash',
  UPI: 'UPI', // legacy only: historical records, never a new sale
  CARD: 'Card',
  ESEWA: 'eSewa',
  FONEPAY: 'FonePay',
  QR: 'QR Payment',
  SPLIT: 'Split',
  UDHARO: 'Udharo',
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
  UDHARO_METHOD,
  CHECKOUT_PAYMENT_METHODS,
  isUdharoMethod,
  isNepalMethod,
  paymentMethodLabel,
  nepalPaymentConfig,
  nepalPaymentConfigs,
  enabledNepalMethods,
  assertNepalMethodsEnabled,
};
