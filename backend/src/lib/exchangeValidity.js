// Exchange / return validity window ("7 din bhitra matra exchange").
//
// ShopSettings.exchangeValidityDays: days from the original bill date
// within which a return/exchange is allowed. Default 7; 0 = unlimited.
// Past the window the return is refused with 400 +
// code EXCHANGE_VALIDITY_EXPIRED unless the request carries
// exchangeOverride: true AND the signed-in user is an admin (the flag
// alone, from a cashier or an API key, never bypasses the rule).
const { httpError } = require('./http');

const DAY_MS = 86400000;

function validityDays(settings) {
  const d = settings?.exchangeValidityDays;
  // Rows predating the column / partial settings objects: shop default 7.
  return Number.isInteger(d) && d >= 0 ? d : 7;
}

// Throws when `invoice` is older than the validity window and no valid
// admin override is present. `user` is req.user / ctx.user (may be
// undefined for External API / MCP checkouts — those can never override).
function assertExchangeValidity({ settings, invoice, override = false, user = null, now = new Date() }) {
  const days = validityDays(settings);
  if (days === 0) return; // unlimited
  const ageMs = now.getTime() - new Date(invoice.createdAt).getTime();
  if (ageMs <= days * DAY_MS) return;
  if (override && user?.role === 'admin') return;
  const ageDays = Math.floor(ageMs / DAY_MS);
  throw httpError(
    `Exchange validity expired: bill ${invoice.invoiceNumber || `#${invoice.id}`} is ${ageDays} day(s) old and this shop allows exchange within ${days} day(s). An admin can override.`,
    400,
    'EXCHANGE_VALIDITY_EXPIRED'
  );
}

module.exports = { assertExchangeValidity, validityDays };
