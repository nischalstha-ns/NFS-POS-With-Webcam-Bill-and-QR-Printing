// Held / parked POS carts (SALES-001): multiple named holds, safe resume,
// expiry. The hold stores a cart snapshot only — prices/stock are always
// re-read from the catalog when the cart is resumed and billed.

const DEFAULT_HOLD_HOURS = 24;
const MAX_HOLD_HOURS = 24 * 7;
const MAX_HELD_PER_USER = 50;

function httpErr(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

// Normalises client cart lines. Display fields (name/price) are kept for
// the holds list only; productId/variantId/quantity are the real payload.
function normalizeHeldItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw httpErr('A held cart needs at least one item');
  if (raw.length > 200) throw httpErr('A held cart can have at most 200 lines');
  return raw.map((it) => {
    const productId = Number(it?.productId);
    const quantity = Number(it?.quantity);
    if (!Number.isInteger(productId) || productId <= 0) throw httpErr('Each held item needs a valid productId');
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      throw httpErr('Each held item needs a quantity above 0');
    }
    const variantId = it?.variantId == null ? null : Number(it.variantId);
    if (variantId != null && (!Number.isInteger(variantId) || variantId <= 0)) {
      throw httpErr('Invalid variantId on a held item');
    }
    return {
      productId,
      variantId,
      quantity,
      name: typeof it?.name === 'string' ? it.name.trim().slice(0, 200) : null,
      variantLabel: typeof it?.variantLabel === 'string' ? it.variantLabel.trim().slice(0, 120) : null,
      price: Number.isFinite(Number(it?.price)) ? Math.max(0, Number(it.price)) : null,
      unitCodes: Array.isArray(it?.unitCodes)
        ? [...new Set(it.unitCodes.map((c) => String(c).trim().toUpperCase()).filter(Boolean))].slice(0, 1000)
        : [],
    };
  });
}

function holdExpiry(hours, now = new Date()) {
  const h = Number(hours);
  const clamped = Number.isFinite(h) && h > 0 ? Math.min(h, MAX_HOLD_HOURS) : DEFAULT_HOLD_HOURS;
  return new Date(now.getTime() + clamped * 3600000);
}

function isExpired(hold, now = new Date()) {
  return hold.status === 'HELD' && new Date(hold.expiresAt).getTime() <= now.getTime();
}

// Public shape: parsed items + live expiry flag, no raw JSON string.
function serializeHold(hold, now = new Date()) {
  let items = [];
  try { items = JSON.parse(hold.itemsJson); } catch { items = []; }
  return {
    id: hold.id, name: hold.name,
    customerName: hold.customerName, customerPhone: hold.customerPhone,
    items, itemCount: hold.itemCount, estimatedTotal: hold.estimatedTotal,
    note: hold.note, status: hold.status, expired: isExpired(hold, now),
    expiresAt: hold.expiresAt, createdByName: hold.createdByName,
    createdAt: hold.createdAt, updatedAt: hold.updatedAt,
    resumedAt: hold.resumedAt, resumedByName: hold.resumedByName,
  };
}

module.exports = {
  DEFAULT_HOLD_HOURS, MAX_HOLD_HOURS, MAX_HELD_PER_USER,
  normalizeHeldItems, holdExpiry, isExpired, serializeHold,
};
