// Online orders from e-commerce stores (API / WooCommerce / Shopify) —
// click-and-collect or delivery.
//
// Stock model: an order does NOT move Product.stock. Open orders (NEW,
// PACKING, READY) are *reservations*: availability = stock − reserved. Stock
// is only decremented when the order is handed over (COLLECTED) — so
// cancelling an order needs no stock unwinding.
//
// Billing follows who took the money. An order the website already charged
// (`paid`) is handed over WITHOUT a POS bill — the website issued the invoice,
// billing again would double-count the sale. An order to be paid at pickup
// (`paid: false`) is billed here, at hand-over, through the normal checkout
// (payment method, GST invoice, receipt). The cashier can override either way.
const crypto = require('crypto');
const prisma = require('./prisma');
const { round2, effectivePrice } = require('./pricing');
const { r3 } = require('./qty');
const { performCheckout, checkoutSchema } = require('./checkout');
const { notifyEvent, notifyStockChange } = require('./webhooks');
const { recordMovement } = require('./stockMovements');

const { getSettings } = require('./settings');
const { lacksStock, quantityByProduct } = require('./stock');
const { httpError } = require('./http');


const { ORDER_STATUS, OPEN_ORDER_STATUSES, ORDER_TRANSITIONS } = require('./statuses');
// 8 chars, no look-alikes (0/O, 1/I) — read out loud or scanned as
// Code128. 32^8 ≈ 1.1e12 (audit 70; was 6 chars with no uniqueness
// check, so a collision handed over the wrong order). Rejection
// sampling avoids modulo bias.
function pickupCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  while (out.length < 8) {
    for (const b of crypto.randomBytes(16)) {
      if (b < 256 - (256 % alphabet.length)) out += alphabet[b % alphabet.length];
      if (out.length === 8) break;
    }
  }
  return out;
}

async function uniquePickupCode(tx) {
  for (let i = 0; i < 10; i++) {
    const code = pickupCode();
    const clash = await tx.order.findFirst({ where: { pickupCode: code, status: { in: OPEN_ORDER_STATUSES } }, select: { id: true } });
    if (!clash) return code;
  }
  throw httpError('Could not allocate a pickup code — try again', 503);
}

async function reservedByProduct(tx, productIds) {
  const rows = await tx.orderItem.groupBy({
    by: ['productId'],
    where: { productId: { in: productIds }, order: { status: { in: OPEN_ORDER_STATUSES } } },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.productId, r._sum.quantity || 0]));
}

/** items: [{ productId, quantity }] — prices always come from the catalog. */
async function createOrder(input) {
  const { channel, externalId = null, fulfilment = 'PICKUP', customer = {}, items, note = null, paid = false, paymentRef = null, apiKeyId = null, integrationId = null } = input;
  if (!items?.length) throw httpError('Order has no items');
  // externalId is only unique within its sender (API key / connected store), so
  // one key can neither read nor squat another key's order ids.
  const dedupScope = apiKeyId ? `key:${apiKeyId}` : integrationId ? `store:${integrationId}` : '';

  return prisma.$transaction(async (tx) => {
    if (externalId) {
      const prior = await tx.order.findUnique({ where: { channel_dedupScope_externalId: { channel, dedupScope, externalId } }, include: { items: true } });
      if (prior) return { order: prior, deduplicated: true };
    }
    const settings = await getSettings(tx);
    const products = await tx.product.findMany({ where: { id: { in: items.map((i) => i.productId) } } });
    const map = new Map(products.map((p) => [p.id, p]));
    const reserved = await reservedByProduct(tx, [...map.keys()]);

    const wanted = quantityByProduct(items);
    const lines = [];
    for (const it of items) {
      const p = map.get(it.productId);
      if (!p) throw httpError(`Product ${it.productId} not found`, 404);
      const available = r3(p.stock - (reserved.get(p.id) || 0));
      if (lacksStock(settings, available, wanted.get(p.id))) {
        throw httpError(`Not enough stock for "${p.name}" (available ${available})`, 409);
      }
      lines.push({ productId: p.id, name: p.name, quantity: it.quantity, price: effectivePrice(p) });
    }
    const total = round2(lines.reduce((s, l) => s + l.price * l.quantity, 0));
    const order = await tx.order.create({
      data: {
        channel, externalId, dedupScope, fulfilment, pickupCode: await uniquePickupCode(tx), note, paid, paymentRef, apiKeyId, integrationId, total,
        customerName: customer.name || 'Online Customer', customerPhone: customer.phone || null, customerEmail: customer.email || null,
        items: { create: lines },
      },
      include: { items: true },
    });
    return { order, deduplicated: false };
  }).then((out) => {
    if (!out.deduplicated) emitOrderEvent('order.created', out.order, null);
    return out;
  });
}

// One place every status change goes through: tell the API-key owner (signed
// webhook) and push the new status to the originating WooCommerce/Shopify
// store. Both are fire-and-forget — the till never waits on a storefront.
function emitOrderEvent(event, order, previousStatus) {
  const data = { ...publicOrder(order), previousStatus };
  notifyEvent(event, data, { apiKeyId: order.apiKeyId });
  if (order.integrationId && event === 'order.updated') {
    require('./stores').pushOrderStatus(order).catch((e) => console.error(`order status push to store failed (order ${order.id}): ${e.message}`));
  }
}

function publicOrder(o) {
  return {
    id: o.id, channel: o.channel, externalId: o.externalId, status: o.status, fulfilment: o.fulfilment,
    pickupCode: o.pickupCode, customerName: o.customerName, customerPhone: o.customerPhone, total: o.total, paid: o.paid,
    invoiceId: o.invoiceId, createdAt: o.createdAt, updatedAt: o.updatedAt,
    items: (o.items || []).map((i) => ({ productId: i.productId, name: i.name, quantity: i.quantity, price: i.price })),
  };
}

async function setStatus(id, status) {
  const o = await prisma.order.findUnique({ where: { id }, include: { items: true } });
  if (!o) throw httpError('Order not found', 404);
  if (!(ORDER_TRANSITIONS[o.status] || []).includes(status)) throw httpError(`Cannot move an order from ${o.status} to ${status}`, 409);
  const updated = await prisma.order.update({ where: { id }, data: { status }, include: { items: true } });
  emitOrderEvent('order.updated', updated, o.status);
  return updated;
}

/**
 * Hand the order over. `bill` (default: bill only if the website has NOT
 * already been paid) decides between:
 *   - bill:  checkout through the shared service -> invoice + payment here;
 *   - no bill: just take the goods out of stock (the website holds the invoice).
 * `serials` maps productId -> [serial...] for IMEI-tracked products (billing only).
 */
async function collect(id, { bill, paymentMethod = 'CASH', amountPaid = 0, serials = {}, user } = {}) {
  const o = await prisma.order.findUnique({ where: { id }, include: { items: true } });
  if (!o) throw httpError('Order not found', 404);
  if (o.status === ORDER_STATUS.COLLECTED) throw httpError('Order was already collected', 409);
  if (o.status === ORDER_STATUS.CANCELLED) throw httpError('Order is cancelled', 409);
  const doBill = bill === undefined ? !o.paid : bill;

  if (!doBill) return handOverWithoutBill(o);

  // Claim the order atomically BEFORE billing: two concurrent hand-overs (a
  // double click, two tills) would otherwise both pass the status check and
  // bill — and decrement stock — twice. Only the caller whose conditional
  // update flips the row proceeds; a failed bill releases the claim.
  const claimed = await prisma.order.updateMany({ where: { id, status: { in: OPEN_ORDER_STATUSES } }, data: { status: ORDER_STATUS.COLLECTED } });
  if (claimed.count !== 1) throw httpError('Order was already collected or cancelled', 409);
  try {
    return await billClaimedOrder(o, { paymentMethod, amountPaid, serials, user });
  } catch (e) {
    await prisma.order.updateMany({ where: { id, status: ORDER_STATUS.COLLECTED, invoiceId: null }, data: { status: o.status } });
    throw e;
  }
}

async function billClaimedOrder(o, { paymentMethod, amountPaid, serials, user }) {
  const id = o.id;
  const body = checkoutSchema.parse({
    customerName: o.customerName,
    customerPhone: o.customerPhone || '',
    items: o.items.map((i) => ({ productId: i.productId, quantity: i.quantity, serials: serials[i.productId] })),
    // Website already took the money: never book it as drawer cash (or a
    // due for the unpaid cash shortfall) — a cash selection becomes CARD,
    // any explicit non-cash method is kept as chosen.
    paymentMethod: o.paid ? (paymentMethod === 'CASH' ? 'CARD' : paymentMethod) : paymentMethod,
    amountPaid,
    externalRef: `order-${o.id}`,
  });
  // Idempotent per order: a double-click can't bill twice.
  const { invoice } = await performCheckout(body, { source: 'ORDER', cashierName: user?.name, user, apiKeyId: null });
  const updated = await prisma.order.update({ where: { id }, data: { status: ORDER_STATUS.COLLECTED, invoiceId: invoice.id }, include: { items: true } });
  emitOrderEvent('order.updated', updated, o.status);
  return { order: updated, invoice };
}

// Goods out, no invoice: one transaction claims the order (so concurrent
// hand-overs can't both take stock) and decrements stock; any failure rolls
// the whole thing back, including the claim.
async function handOverWithoutBill(o) {
  const id = o.id;
  const changed = [];
  const updated = await prisma.$transaction(async (tx) => {
    const claimed = await tx.order.updateMany({ where: { id, status: { in: OPEN_ORDER_STATUSES } }, data: { status: ORDER_STATUS.COLLECTED } });
    if (claimed.count !== 1) throw httpError('Order was already collected or cancelled', 409);
    const settings = await getSettings(tx);
    for (const it of o.items) {
      const p = await tx.product.findUnique({ where: { id: it.productId } });
      if (!p) continue; // product deleted since the order — nothing to take out
      if (lacksStock(settings, p.stock, it.quantity)) {
        throw httpError(`Not enough stock for "${p.name}" to hand over (have ${p.stock})`, 409);
      }
      const after = await tx.product.update({ where: { id: p.id }, data: { stock: { decrement: it.quantity } } });
      await recordMovement(tx, {
        productId: p.id, productName: p.name, type: 'ORDER',
        previousStock: p.stock, newStock: after.stock,
        reason: 'Online order handed over (paid online, no POS bill)',
        referenceType: 'ORDER', referenceId: id, referenceLabel: o.pickupCode ?? null,
      });
      if (after.sku) changed.push({ sku: after.sku, stock: after.stock });
    }
    return tx.order.findUnique({ where: { id }, include: { items: true } });
  });
  if (changed.length) notifyStockChange(changed);
  emitOrderEvent('order.updated', updated, o.status);
  return { order: updated };
}

module.exports = { createOrder, setStatus, collect, publicOrder, reservedByProduct, OPEN_ORDER_STATUSES };
