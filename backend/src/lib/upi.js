// UPI was removed as a tender method (new sales: CASH, CARD, ESEWA,
// FONEPAY, QR, plus SPLIT). This file is intentionally a stub: the
// snapshot/push flow cannot delete files, so the old UPI deep-link builder
// is overwritten with this comment and exports nothing. Historical UPI
// invoices/payments/refunds remain readable via the legacy label in
// lib/nepalPayments.js; GET /api/payments/upi answers 410 Gone.
module.exports = {};
