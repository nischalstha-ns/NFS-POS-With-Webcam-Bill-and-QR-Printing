const { z } = require('zod');
const prisma = require('./prisma');
const { computeSale, round2 } = require('./pricing');
const { notifyStockChange } = require('./webhooks');
const { validateSerial, normalizeSerial, addMonths } = require('./serials');
const { qtySchema } = require('./qty');
const { hasPerm } = require('../middleware/auth');
const { parseRates } = require('./fx');
const terminal = require('./terminal');
const verifactu = require('./verifactu/service');

const { getSettings } = require('./settings');
const { lacksStock, quantityByProduct } = require('./stock');
const { netOfSale, allocateTender, normalizePayments } = require('./settlement');
const { variantLabel } = require('./variants');
const { TENDER_METHODS, CHECKOUT_PAYMENT_METHODS, isUdharoMethod, assertNepalMethodsEnabled } = require('./nepalPayments');
const { httpError } = require('./http');
const { assertExchangeValidity } = require('./exchangeValidity');
const { billingMode, allocateBillNumber, isValidNepalPan } = require('./nepalBilling');
const { recordMovement } = require('./stockMovements');
const { creditLimitBreach, creditLimitError, resolveDueDate } = require('./credit');
const { saveEntityImage } = require('./entityImages');
const { planUnitCodes, recordUnitSales, recordUnitReturns } = require('./unitCodes');
const checkoutSchema = z
  .object({
    customerName: z.string().trim().max(200).optional().or(z.literal('')),
    customerPhone: z.string().trim().max(30).optional().or(z.literal('')),
    items: z
      .array(
        z.object({
          productId: z.number().int().positive(),
          // Size/color/custom variant being sold. Required when the
          // product has variants; rejected when it has none.
          variantId: z.number().int().positive().optional(),
          quantity: qtySchema,
          // IMEI / serial numbers for serial-tracked products — exactly
          // `quantity` of them, each an in-stock unit of that product.
          serials: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
          // Unique per-piece QR codes scanned for this line (audit 64).
          unitCodes: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
          // Per-line manual discount (percent of line base / flat amount
          // capped at line base). Counts toward the cashier discount cap.
          discountType: z.enum(['percent', 'amount']).nullish(),
          discountValue: z.number().min(0).default(0),
        })
      )
      .default([]),
    discountType: z.enum(['percent', 'amount']).nullish(),
    discountValue: z.number().min(0).default(0),
    pointsRedeemed: z.number().int().min(0).default(0),
    // UDHARO is checkout-only (see nepalPayments.js): the invoice records
    // paymentMethod='UDHARO' and the unpaid remainder becomes customer due.
    // Split allocations below stay TENDER_METHODS-only — udharo is not money
    // received, so it can never be one leg of a split.
    paymentMethod: z.enum(CHECKOUT_PAYMENT_METHODS).default('CASH'),
    amountPaid: z.number().min(0).default(0),
    // Udharo only: the real tender for any portion paid now (partial
    // payment). Recorded as the InvoicePayment row so day-end/reports count
    // the paid-now money under that method and exclude the due portion.
    // Ignored for other payment methods. Defaults to CASH.
    udharoPaidMethod: z.enum(TENDER_METHODS).default('CASH'),
    // POS idempotency key: retrying with the same key returns the original
    // invoice (no second stock deduction / terminal re-verification).
    checkoutKey: z.string().trim().min(8).max(120).optional(),
    // Split tender allocations. When present (non-zero after dedupe) these
    // replace paymentMethod/amountPaid; repeated methods are summed.
    payments: z
      .array(z.object({ method: z.enum(TENDER_METHODS), amount: z.number().min(0) }))
      .max(6)
      .optional(),
    // Old outstanding due the customer chooses to clear as part of this bill.
    // Added on top of the goods total for what the cashier collects.
    duePaid: z.number().min(0).default(0),
    // Items being returned on this bill, grouped by the original invoice they
    // were sold on. refundAmount is optional per line (defaults to the price
    // originally charged for that quantity) so the cashier can refund less.
    returns: z
      .array(
        z.object({
          invoiceId: z.number().int().positive(),
          items: z
            .array(
              z.object({
                invoiceItemId: z.number().int().positive(),
                quantity: qtySchema,
                refundAmount: z.number().min(0).optional(),
                // Required for serial-tracked items: which sold units come back.
                serials: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
                unitCodes: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
                condition: z.enum(['GOOD', 'DAMAGED']).optional(),
              })
            )
            .min(1),
        })
      )
      .default([]),
    // How to settle a refund that exceeds the purchase: pay it out in cash or
    // keep it as reusable store credit on the customer.
    refundMode: z.enum(['CASH', 'CREDIT']).default('CASH'),
    // Admin override for an exchange past the validity window
    // (ShopSettings.exchangeValidityDays). Honoured only for admin users.
    exchangeOverride: z.boolean().default(false),
    // Existing store credit the customer spends on this bill.
    creditApplied: z.number().min(0).default(0),
    // Optional explicit due date for the udharo part of this bill; default
    // is the customer's creditDueDays (else 30 days) from today.
    dueDate: z.string().trim().max(40).optional(),
    // Idempotency key for API/webhook bills — the same ref never bills twice.
    externalRef: z.string().trim().min(1).max(120).optional(),
    customerGstin: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/, 'GSTIN must be 15 characters').optional().or(z.literal('')),
    // Nepal buyer details for the tax invoice / PAN bill snapshot.
    customerPan: z.string().trim().regex(/^[0-9]{9}$/, 'Buyer PAN must be exactly 9 digits').optional().or(z.literal('')),
    customerAddress: z.string().trim().max(300).optional().or(z.literal('')),
    // Optional photo for a NEW customer created at POS (data URL). Ignored
    // for existing customers — changing their photo is manager/admin.
    customerImage: z.string().max(1_200_000).optional(),
    // Bill note from the POS sidebar Note section.
    note: z.string().trim().max(500).optional().or(z.literal('')),
    // Multi-currency: the currency the customer pays in. The RATE is always
    // taken from the server's own table, never from the client.
    payCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
    // Card terminal: id of a payment the reader reports as completed. The
    // server re-verifies it with the provider before trusting it.
    terminalPaymentId: z.string().trim().max(100).optional(),
  })
  .refine((d) => d.discountType !== 'percent' || d.discountValue <= 100, {
    message: 'Percent discount cannot exceed 100%',
  })
  .refine((d) => d.items.every((i) => i.discountType !== 'percent' || i.discountValue <= 100), {
    message: 'Percent discount cannot exceed 100%',
  })
  .refine((d) => d.items.length > 0 || d.returns.length > 0 || d.duePaid > 0, {
    message: 'Add an item to sell, a return, or a previous due to collect',
  })
  .refine(
    (d) => {
      const ids = d.returns.flatMap((g) => g.items.map((l) => l.invoiceItemId));
      return new Set(ids).size === ids.length;
    },
    { message: 'Each invoice line may appear only once in the returns' }
  );


// An idempotency key identifies ONE bill. A retry of that bill returns the
// original invoice; the same key carrying different goods is a client bug
// (stale key reuse) and must fail loudly — silently returning the old
// invoice would show the cashier a "successful" bill for goods that were
// never sold or stock-deducted. Compared: sold lines, returned lines and
// the customer phone (tender amounts may legitimately be re-sent).
function soldLinesKey(items) {
  return (items || [])
    .map((i) => `${i.productId}:${i.variantId ?? ''}:${i.quantity}`)
    .sort()
    .join('|');
}
async function assertSameBill(prior, body) {
  const sameItems = soldLinesKey(prior.items) === soldLinesKey(body.items);
  const samePhone = (prior.customerPhone || '') === (body.customerPhone || '');
  const wantReturns = (body.returns || [])
    .flatMap((g) => g.items.map((l) => `${l.invoiceItemId}:${l.quantity}`))
    .sort()
    .join('|');
  let sameReturns = wantReturns === '' && !(prior.returnValue > 0);
  if (!sameReturns && wantReturns !== '') {
    // Exchange returns are persisted under the new bill's number as note.
    const rows = await prisma.return.findMany({
      where: { note: `Bill ${prior.invoiceNumber}` },
      include: { items: true },
    });
    const gotReturns = rows
      .flatMap((r) => r.items.map((l) => `${l.invoiceItemId}:${l.quantity}`))
      .sort()
      .join('|');
    sameReturns = gotReturns === wantReturns;
  }
  if (!sameItems || !samePhone || !sameReturns) {
    throw httpError(
      'This checkout key was already used for a different bill — start a new bill instead of retrying with the same key',
      409
    );
  }
  return prior;
}

// Nepal PAN/VAT shops get one unbroken sequential sequence per fiscal
// year (2083/84-0001, allocated atomically from BillCounter). Shops that
// have not configured Nepal billing keep the legacy INV- numbering, and
// old INV- bills are never renumbered.
async function nextInvoiceNumber(tx, settings) {
  if (billingMode(settings) !== 'legacy') {
    return allocateBillNumber(tx, settings);
  }
  const count = await tx.invoice.count();
  const year = new Date().getFullYear();
  return { invoiceNumber: `INV-${year}-${String(count + 1).padStart(5, '0')}`, fiscalYear: null, billSeq: null };
}

/**
 * Finalizes a sale. Every money figure is computed server-side from the
 * catalog and settings; the caller only supplies product ids, quantities and
 * intent. Used by the POS route, the External API and MCP so all three share
 * one set of rules. ctx = { source, apiKeyId, cashierName }.
 * Throws errors carrying `.status`.
 */
async function performCheckout(body, ctx = {}) {
  // Concurrent checkouts can compute the same invoice number (count + 1) or
  // race on the same externalRef: both end in a unique-constraint error with
  // the loser fully rolled back. Retry the number clash; answer an
  // externalRef clash with the bill that won.
  for (let attempt = 0; ; attempt++) {
    try {
      return await performCheckoutOnce(body, ctx);
    } catch (e) {
      if (e?.code !== 'P2002') throw e;
      if (body.checkoutKey) {
        const prior = await prisma.invoice.findUnique({
          where: { checkoutKey: body.checkoutKey },
          include: { items: true, payments: true },
        });
        if (prior) return { invoice: await assertSameBill(prior, body), deduplicated: true };
      }
      if (ctx.apiKeyId && body.externalRef && /externalRef/.test(JSON.stringify(e.meta ?? {}))) {
        const prior = await prisma.invoice.findUnique({
          where: { apiKeyId_externalRef: { apiKeyId: ctx.apiKeyId, externalRef: body.externalRef } },
          include: { items: true, payments: true },
        });
        if (prior) return { invoice: await assertSameBill(prior, body), deduplicated: true };
      }
      if (attempt >= 3) throw e;
    }
  }
}

// Validates every line returned on this bill against its ORIGINAL invoice:
// the item must belong to that invoice and the quantity can't exceed what's
// still returnable (sold minus already returned). The refund defaults to what
// was originally charged for that quantity and can only be lowered, never
// raised above it — you can't refund more than the customer paid.
async function collectReturns(tx, returns, { settings = null, user = null, override = false } = {}) {
  let returnValue = 0;
  const restock = new Map();
  const restockVariants = new Map();
  const returnRecords = [];
  const returnSerials = [];
  const returnUnits = [];
  for (const grp of returns) {
    const original = await tx.invoice.findUnique({ where: { id: grp.invoiceId }, include: { items: true } });
    if (!original) throw httpError(`Invoice ${grp.invoiceId} not found for return`, 404);
    if (original.status === 'CANCELLED') throw httpError(`Bill ${original.invoiceNumber} is cancelled — nothing can be returned against it`, 409);
    assertExchangeValidity({ settings, invoice: original, override, user });
    const itemMap = new Map(original.items.map((it) => [it.id, it]));
    const lines = [];
    let groupRefund = 0;
    for (const rl of grp.items) {
      const invItem = itemMap.get(rl.invoiceItemId);
      if (!invItem) throw httpError('Return item not found on that invoice', 404);
      const already = await tx.returnItem.aggregate({
        where: { invoiceItemId: invItem.id },
        _sum: { quantity: true },
      });
      const returnable = invItem.quantity - (already._sum.quantity || 0);
      if (rl.quantity > returnable + 1e-9) {
        throw httpError(`Only ${returnable} of "${invItem.name}" can still be returned`, 409);
      }
      const maxRefund = round2((invItem.total / invItem.quantity) * rl.quantity);
      const refund = rl.refundAmount != null ? round2(Math.min(Math.max(0, rl.refundAmount), maxRefund)) : maxRefund;
      groupRefund = round2(groupRefund + refund);
      returnValue = round2(returnValue + refund);
      restock.set(invItem.productId, (restock.get(invItem.productId) || 0) + rl.quantity);
      if (invItem.variantId) {
        restockVariants.set(invItem.variantId, (restockVariants.get(invItem.variantId) || 0) + rl.quantity);
      }
      // If IMEIs were recorded on this line, the return must say which ones come back.
      const soldUnits = await tx.serialUnit.findMany({ where: { invoiceItemId: invItem.id, status: 'SOLD' } });
      if (soldUnits.length > 0) {
        const sers = new Set((rl.serials || []).map(normalizeSerial));
        const back = soldUnits.filter((u) => sers.has(u.serial));
        if (sers.size !== rl.quantity || back.length !== sers.size) {
          throw httpError(`Returning "${invItem.name}": enter the ${rl.quantity} IMEI / serial number(s) being returned (from this bill)`, 400);
        }
        returnSerials.push(...back.map((u) => ({ id: u.id, invoiceId: original.id })));
      }
      returnUnits.push({
        invoiceItemId: invItem.id, quantity: rl.quantity,
        unitCodes: rl.unitCodes, condition: rl.condition,
      });
      lines.push({
        invoiceItemId: invItem.id,
        productId: invItem.productId,
        name: invItem.name,
        quantity: rl.quantity,
        refundAmount: refund,
      });
    }
    returnRecords.push({ invoiceId: original.id, customerId: original.customerId, groupRefund, lines, originalItems: original.items });
  }
  return { returnValue, restock, restockVariants, returnRecords, returnSerials, returnUnits };
}

// Loads the products being sold and refuses a line the shop can't cover.
async function loadSaleLines(tx, settings, items) {
  const productIds = items.map((i) => i.productId);
  const products = await tx.product.findMany({
    where: { id: { in: productIds } },
    include: { variants: true },
  });
  const productMap = new Map(products.map((p) => [p.id, p]));

  const wanted = quantityByProduct(items);
  const wantedVariant = new Map();
  for (const item of items) {
    if (item.variantId) wantedVariant.set(item.variantId, (wantedVariant.get(item.variantId) || 0) + item.quantity);
  }
  const lines = [];
  for (const item of items) {
    const product = productMap.get(item.productId);
    if (!product) throw httpError(`Product ${item.productId} not found`, 404);
    if (lacksStock(settings, product.stock, wanted.get(product.id))) {
      throw httpError(`Insufficient stock for "${product.name}" (have ${product.stock}, need ${wanted.get(product.id)})`, 409);
    }
    let variant = null;
    if (product.variants.length > 0) {
      if (!item.variantId) {
        throw httpError(`"${product.name}" has size/color variants — pick a variant to sell`, 400);
      }
      variant = product.variants.find((v) => v.id === item.variantId) || null;
      if (!variant) throw httpError(`Variant ${item.variantId} does not belong to "${product.name}"`, 400);
      if (lacksStock(settings, variant.stock, wantedVariant.get(variant.id))) {
        throw httpError(
          `Insufficient stock for "${product.name}" (${variantLabel(variant)}) (have ${variant.stock}, need ${wantedVariant.get(variant.id)})`,
          409
        );
      }
    } else if (item.variantId) {
      throw httpError(`"${product.name}" has no variants`, 400);
    }
    // Variant price override: pricing sees a product copy at the variant
    // price; everything else (tax, discount, cost) stays the product's.
    const priced =
      variant && variant.sellingPrice != null ? { ...product, sellingPrice: variant.sellingPrice } : product;
    lines.push({ product: priced, quantity: item.quantity, variant, discountType: item.discountType ?? null, discountValue: item.discountValue ?? 0 });
  }
  return lines;
}

async function planSerials(tx, settings, items, lines) {
  // IMEI / serial numbers are captured at the moment of SALE only (never
  // pre-registered in stock), and only when the shop switched the feature
  // on and the product is flagged. A unit can be sold once; it can be sold
  // again only after it was returned.
  const tracking = Boolean(settings.serialTracking);
  const serialPlan = []; // [{ lineIndex, serials, existing: Map(serial -> unit) }]
  const seenSerials = new Set();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const product = lines[i].product;
    if (!tracking) continue; // feature off: serials are ignored, the product sells like any other
    if (!product.trackSerial) {
      if (item.serials?.length) throw httpError(`"${product.name}" does not use IMEI / serial numbers`, 400);
      continue;
    }
    const wanted = (item.serials || []).map((s) => {
      const v = validateSerial(s);
      if (!v.ok) throw httpError(v.error, 400);
      return v.serial;
    });
    if (wanted.length !== item.quantity) {
      throw httpError(`"${product.name}" needs ${item.quantity} IMEI / serial number(s), got ${wanted.length}`, 400);
    }
    for (const s of wanted) {
      if (seenSerials.has(s)) throw httpError(`IMEI / serial ${s} appears twice on this bill`, 400);
      seenSerials.add(s);
    }
    const units = await tx.serialUnit.findMany({ where: { serial: { in: wanted } }, include: { invoiceItem: { select: { invoice: { select: { invoiceNumber: true } } } } } });
    const existing = new Map(units.map((u) => [u.serial, u]));
    for (const s of wanted) {
      const u = existing.get(s);
      if (!u) continue;
      if (u.status === 'SOLD') {
        throw httpError(`IMEI / serial ${s} was already sold${u.invoiceItem ? ` on ${u.invoiceItem.invoice.invoiceNumber}` : ''} — return it first`, 409);
      }
      if (u.productId !== product.id) throw httpError(`IMEI / serial ${s} belongs to a different product`, 409);
    }
    serialPlan.push({ lineIndex: i, serials: wanted, existing });
  }
  return serialPlan;
}

async function resolveCustomer(tx, body, settings) {
  // Resolve customer (needed for loyalty). Match by phone; create if new
  // and a name was given. Cap redeemable points at the customer's balance.
  let customer = null;
  if (body.customerPhone) {
    customer = await tx.customer.findUnique({ where: { phone: body.customerPhone } });
    if (!customer && body.customerName) {
      customer = await tx.customer.create({
        data: {
          name: body.customerName,
          phone: body.customerPhone,
          address: body.customerAddress || null,
          panNumber: body.customerPan || null,
          imageFile: body.customerImage ? saveEntityImage(body.customerImage) : null,
        },
      });
    } else if (customer && (body.customerPan || body.customerAddress)) {
      // Fill in only what is MISSING (audit 70): a checkout matched by
      // phone must not silently overwrite the customer's stored PAN /
      // address — anyone who knows a phone number could otherwise
      // rewrite another customer's tax identity for future bills.
      // Correcting a stored value is the Customers screen's job.
      const fill = {
        ...(body.customerPan && !customer.panNumber ? { panNumber: body.customerPan } : {}),
        ...(body.customerAddress && !customer.address ? { address: body.customerAddress } : {}),
      };
      if (Object.keys(fill).length) {
        customer = await tx.customer.update({ where: { id: customer.id }, data: fill });
      }
    }
  }

  let pointsRedeemed = body.pointsRedeemed;
  if (!settings.loyaltyEnabled || !customer) pointsRedeemed = 0;
  if (customer && pointsRedeemed > customer.loyaltyPoints) pointsRedeemed = customer.loyaltyPoints;
  return { customer, pointsRedeemed };
}

function assertDiscountAllowed(user, computed) {
  // Granular rights: a manual discount needs the 'discount' right and is
  // capped at the cashier's own limit (% of the pre-discount subtotal).
  if (user && computed.discountAmount > 0) {
    if (!hasPerm(user, 'discount')) {
      throw Object.assign(new Error("You don't have permission to give discounts"), { status: 403, code: 'PERMISSION_DENIED' });
    }
    const cap = user.role === 'admin' ? null : user.maxDiscountPercent;
    if (cap != null && computed.subtotal > 0 && (computed.discountAmount / computed.subtotal) * 100 > cap + 1e-9) {
      throw Object.assign(new Error(`Your discount limit is ${cap}% of the bill`), { status: 403, code: 'DISCOUNT_LIMIT' });
    }
  }
}

// The units sold on this bill become SOLD (with their warranty clock) and the
// units returned on it become RETURNED, each with an audit event.
async function recordSerialMovements(tx, { serialPlan, returnSerials, lines, created, invoiceNumber }) {
  const soldAt = new Date();
  for (const plan of serialPlan) {
    const invItem = created.items[plan.lineIndex];
    const months = lines[plan.lineIndex].product.warrantyMonths || 0;
    const warrantyEndsAt = months > 0 ? addMonths(soldAt, months) : null;
    for (const serial of plan.serials) {
      const prev = plan.existing.get(serial);
      const unit = prev
        ? await tx.serialUnit.update({ where: { id: prev.id }, data: { status: 'SOLD', invoiceItemId: invItem.id, soldAt, warrantyEndsAt } })
        : await tx.serialUnit.create({ data: { productId: lines[plan.lineIndex].product.id, serial, status: 'SOLD', invoiceItemId: invItem.id, soldAt, warrantyEndsAt } });
      await tx.serialEvent.create({ data: { serialId: unit.id, type: 'SOLD', invoiceId: created.id, note: invoiceNumber } });
    }
  }
  for (const rs of returnSerials) {
    await tx.serialUnit.update({ where: { id: rs.id }, data: { status: 'RETURNED' } });
    await tx.serialEvent.create({ data: { serialId: rs.id, type: 'RETURNED', invoiceId: rs.invoiceId, note: invoiceNumber } });
  }
}

// Persists the returns taken on this bill (audit trail + fiscal record).
async function persistReturns(tx, { returnRecords, refundValue, refundMode, invoiceNumber, settings }) {
  for (const rr of returnRecords) {
    const createdReturn = await tx.return.create({
      data: {
        invoiceId: rr.invoiceId,
        customerId: rr.customerId,
        totalRefund: rr.groupRefund,
        refundMethod: refundValue > 0 ? refundMode : 'BILL_OFFSET',
        note: `Bill ${invoiceNumber}`,
        items: { create: rr.lines },
      },
      include: { items: true },
    });
    await verifactu.recordReturn(tx, settings, createdReturn, rr.originalItems);
  }
}

// Returned units go back on the shelf; sold units come off it. Each change
// leaves a StockMovement row (INV-002) with previous/new levels; sold lines
// are aggregated per product/variant so previous/new are unambiguous.
async function moveStock(tx, { sold, restock, restockVariants, invoiceId, invoiceNumber, user }) {
  const ref = { referenceType: 'INVOICE', referenceId: invoiceId ?? null, referenceLabel: invoiceNumber ?? null, user };
  // Variant restocks first (their product totals are part of `restock`).
  const variantBefore = new Map();
  for (const [variantId, qty] of restockVariants || []) {
    const before = await tx.productVariant.findUnique({ where: { id: variantId } });
    if (before) variantBefore.set(variantId, { stock: before.stock, productId: before.productId, label: variantLabel(before) });
    await tx.productVariant.update({ where: { id: variantId }, data: { stock: { increment: qty } } });
  }
  for (const [productId, qty] of restock) {
    const before = await tx.product.findUnique({ where: { id: productId }, select: { name: true, stock: true } });
    await tx.product.update({ where: { id: productId }, data: { stock: { increment: qty } } });
    if (before) {
      const variantsHere = [...(restockVariants || [])].filter(([vid]) => variantBefore.get(vid)?.productId === productId);
      if (variantsHere.length === 0) {
        await recordMovement(tx, {
          productId, productName: before.name, type: 'RETURN',
          previousStock: before.stock, newStock: before.stock + qty,
          reason: 'Return/exchange restock', ...ref,
        });
      } else {
        let running = before.stock;
        for (const [variantId, vQty] of variantsHere) {
          const info = variantBefore.get(variantId);
          await recordMovement(tx, {
            productId, productName: before.name, variantId, variantLabel: info.label, type: 'RETURN',
            previousStock: running, newStock: running + vQty,
            previousVariantStock: info.stock, newVariantStock: info.stock + vQty,
            reason: 'Return/exchange restock', ...ref,
          });
          running += vQty;
        }
        const plainQty = qty - variantsHere.reduce((sum, [, vQty]) => sum + vQty, 0);
        if (plainQty > 0) {
          await recordMovement(tx, {
            productId, productName: before.name, type: 'RETURN',
            previousStock: running, newStock: running + plainQty,
            reason: 'Return/exchange restock', ...ref,
          });
        }
      }
    }
  }
  const soldByProduct = new Map();
  const soldByVariant = new Map();
  for (const item of sold) {
    soldByProduct.set(item.productId, (soldByProduct.get(item.productId) || 0) + item.quantity);
    if (item.variantId) soldByVariant.set(item.variantId, (soldByVariant.get(item.variantId) || 0) + item.quantity);
  }
  const variantInfo = new Map();
  for (const [variantId, qty] of soldByVariant) {
    const before = await tx.productVariant.findUnique({ where: { id: variantId } });
    if (before) variantInfo.set(variantId, { before: before.stock, productId: before.productId, label: variantLabel(before) });
    await tx.productVariant.update({ where: { id: variantId }, data: { stock: { decrement: qty } } });
  }
  for (const [productId, qty] of soldByProduct) {
    const before = await tx.product.findUnique({ where: { id: productId }, select: { name: true, stock: true } });
    await tx.product.update({ where: { id: productId }, data: { stock: { decrement: qty } } });
    if (before) {
      const variantsHere = [...soldByVariant.entries()].filter(([vid]) => variantInfo.get(vid)?.productId === productId);
      if (variantsHere.length === 0) {
        await recordMovement(tx, {
          productId, productName: before.name, type: 'SALE',
          previousStock: before.stock, newStock: before.stock - qty,
          reason: 'Sale', ...ref,
        });
      } else {
        // One row per variant, product previous/new running sequentially.
        let running = before.stock;
        for (const [variantId, vQty] of variantsHere) {
          const info = variantInfo.get(variantId);
          await recordMovement(tx, {
            productId, productName: before.name, variantId, variantLabel: info.label, type: 'SALE',
            previousStock: running, newStock: running - vQty,
            previousVariantStock: info.before, newVariantStock: info.before - vQty,
            reason: 'Sale', ...ref,
          });
          running -= vQty;
        }
        const plainQty = qty - variantsHere.reduce((sum, [, vQty]) => sum + vQty, 0);
        if (plainQty > 0) {
          await recordMovement(tx, {
            productId, productName: before.name, type: 'SALE',
            previousStock: running, newStock: running - plainQty, reason: 'Sale', ...ref,
          });
        }
      }
    }
  }
}

// Running balances the POS reads back on the customer's next visit.
async function updateCustomerBalances(tx, { customer, computed, dueAmount, previousDuePaid, refundMode, refundValue, creditApplied }) {
  // totalDue ("udhaar") and creditBalance are the running balances the
  // POS reads back on the customer's next visit. They used to be kept
  // with Prisma `increment`, which performs the addition inside SQLite's
  // REAL (float) column — so tiny binary rounding residue accumulated
  // across many bills and a fully-paid customer could keep showing e.g.
  // Rs. 0.00…03 still owing that never cleared, and reappeared on the
  // next bill. Compute the new balances in JS and round to paise so the
  // stored value is always clean (round2 collapses sub-paise noise to
  // exactly 0). Safe read-modify-write: we're inside the checkout
  // $transaction and already hold this customer row.
  const newTotalDue = round2(customer.totalDue + dueAmount - previousDuePaid);
  const creditDelta = (refundMode === 'CREDIT' ? refundValue : 0) - creditApplied;
  const newCredit = round2(customer.creditBalance + creditDelta);
  await tx.customer.update({
    where: { id: customer.id },
    data: {
      loyaltyPoints: { increment: computed.pointsEarned - computed.pointsRedeemed },
      totalSpent: round2(customer.totalSpent + computed.totalAmount),
      totalDue: newTotalDue,
      creditBalance: newCredit,
      visits: { increment: 1 },
    },
  });
}

async function performCheckoutOnce(body, ctx = {}) {
  // POS idempotency: a retry with the same checkoutKey returns the original
  // invoice BEFORE terminal verification, so a retry never re-verifies or
  // re-charges a card payment and never deducts stock twice.
  if (body.checkoutKey) {
    const prior = await prisma.invoice.findUnique({
      where: { checkoutKey: body.checkoutKey },
      include: { items: true, payments: true },
    });
    if (prior) return { invoice: await assertSameBill(prior, body), deduplicated: true };
  }
  // Idempotent API bills: a retry with the same (apiKey, externalRef)
  // returns the invoice already created instead of billing twice.
  if (ctx.apiKeyId && body.externalRef) {
    const prior = await prisma.invoice.findUnique({
      where: { apiKeyId_externalRef: { apiKeyId: ctx.apiKeyId, externalRef: body.externalRef } },
      include: { items: true, payments: true },
    });
    if (prior) return { invoice: await assertSameBill(prior, body), deduplicated: true };
  }

  // Card terminal payment: confirmed with the provider BEFORE the DB
  // transaction (a network call must never run while holding SQLite's write
  // lock). The amount is compared to the computed payable inside it.
  let verifiedTerminal = null;
  if (body.terminalPaymentId) {
    if (await prisma.invoice.findFirst({ where: { paymentRef: body.terminalPaymentId }, select: { id: true } })) {
      throw httpError('That card payment was already used for another bill', 409);
    }
    const st = await terminal.getStatus(body.terminalPaymentId);
    if (st.status !== 'PAID') throw httpError(`Card payment is not completed (${st.status})`, 402);
    verifiedTerminal = { id: body.terminalPaymentId, amount: st.amount };
  }

  {
    const result = await prisma.$transaction(async (tx) => {
      const settings = await getSettings(tx);
      if (!settings) throw httpError('Shop settings not configured', 400);

      const lines = await loadSaleLines(tx, settings, body.items);

      const serialPlan = await planSerials(tx, settings, body.items, lines);
      const unitPlan = await planUnitCodes(tx, body.items, lines);

      const { customer, pointsRedeemed } = await resolveCustomer(tx, body, settings);

      const computed = computeSale(lines, {
        discountType: body.discountType || null,
        discountValue: body.discountValue,
        pointsRedeemed,
        settings,
      });

      const saleTotal = computed.totalAmount;

      // Nepal VAT buyer-details rule: a retail (abbreviated) tax invoice
      // is only for sales up to Rs 10,000. At or above that, a full tax
      // invoice needs the buyer's name, address and PAN. Below it, buyer
      // details are optional — but once a buyer PAN is entered, name and
      // address must come with it so the invoice is complete.
      const buyerPan = body.customerPan || customer?.panNumber || '';
      const buyerAddress = body.customerAddress || customer?.address || '';
      const buyerName = body.customerName || customer?.name || '';
      if (settings.vatRegistered && saleTotal >= 10000) {
        if (!buyerName || !buyerAddress || !isValidNepalPan(buyerPan)) {
          throw httpError(
            'VAT sale of Rs 10,000 or more needs buyer name, address and 9-digit PAN for the full tax invoice',
            400
          );
        }
      } else if (buyerPan && (!buyerName || !buyerAddress)) {
        throw httpError('Buyer PAN entered — add buyer name and address for the tax invoice', 400);
      }

      assertDiscountAllowed(ctx.user, computed);

      const { returnValue, restock, restockVariants, returnRecords, returnSerials, returnUnits } = await collectReturns(tx, body.returns, {
        settings,
        user: ctx.user || null,
        override: Boolean(body.exchangeOverride),
      });

      // --- Store credit the customer spends on this bill -------------------
      // Capped at the balance AND at what's still owed after returns, so
      // credit only ever reduces the payable — it can never be cashed out by
      // "spending" more of it than the purchase is worth.
      let creditApplied = 0;
      if (body.creditApplied > 0) {
        if (!customer) throw httpError('A customer is required to use store credit', 400);
        creditApplied = round2(Math.min(body.creditApplied, customer.creditBalance, Math.max(0, saleTotal - returnValue)));
      }

      // Net the returns and any spent credit against the sale. A positive net
      // is what the customer still pays; a negative net is money owed back.
      const { payable, grossRefund } = netOfSale({ saleTotal, returnValue, creditApplied });
      let refundMode = null;
      if (grossRefund > 0) {
        refundMode = body.refundMode;
        if (refundMode === 'CREDIT' && !customer) {
          throw httpError('A customer is required to keep a refund as store credit', 400);
        }
      }

      // Old due the customer wants cleared on this bill, capped at what they
      // actually owe (never raised by anything the client sends).
      let duePaidIntent = 0;
      if (body.duePaid > 0) {
        if (!customer) {
          throw httpError('A customer (with phone number) is required to clear a previous due', 400);
        }
        duePaidIntent = round2(Math.min(body.duePaid, customer.totalDue));
      }

      // Split tender: allocations replace paymentMethod/amountPaid when at
      // least one non-zero row survives dedupe; an empty/zero-only array
      // falls back to the ordinary single-method fields. allocateTender
      // enforces the non-cash cap and rejects split-on-refund (400).
      const allocations = normalizePayments(body.payments);
      const splitMode = allocations.length > 0;
      // Explicit udharo (credit) sale. Semantics:
      // - a customer is mandatory (existing by phone, or name+phone to
      //   create one) — there is nobody to owe the due otherwise;
      // - amountPaid is what is collected NOW, 0..payable for the goods
      //   (partial allowed; 0 = full udharo). When the customer also clears
      //   old due on this bill (duePaid), amountPaid may additionally cover
      //   that capped duePaidIntent, allocated goods-first then old due by
      //   allocateTender exactly like a cash tender. Anything above
      //   payable+duePaidIntent is REJECTED (400), never clamped and never
      //   handed back as change — udharo paid-now is an exact collection,
      //   like a non-cash tender, not cash tendered for change;
      // - dueAmount = payable - amountPaid applied to goods, the credit
      //   limit and dueDate rules below apply unchanged;
      // - no split allocations and no card-terminal payment: both already
      //   describe money received, which contradicts a credit sale.
      const udharoMode = !splitMode && isUdharoMethod(body.paymentMethod);
      if (isUdharoMethod(body.paymentMethod) && splitMode) {
        throw httpError('Udharo cannot be combined with split payment allocations — choose one', 400, 'UDHARO_SPLIT_CONFLICT');
      }
      if (udharoMode && verifiedTerminal) {
        throw httpError('Udharo cannot be combined with a card terminal payment', 400, 'UDHARO_TERMINAL_CONFLICT');
      }
      if (udharoMode && !customer) {
        throw httpError(
          'A customer (with phone number) is required for an udharo (credit) sale',
          400,
          'UDHARO_CUSTOMER_REQUIRED'
        );
      }
      if (udharoMode && grossRefund > 0) {
        throw httpError('Udharo is not available on a refund bill — settle the refund in cash or store credit', 400, 'UDHARO_REFUND_BILL');
      }
      if (udharoMode && round2(body.amountPaid) > round2(payable + duePaidIntent) + 0.004) {
        throw httpError(
          `Udharo amount paid now (${round2(body.amountPaid)}) cannot exceed the amount to collect (${round2(payable + duePaidIntent)})`,
          400,
          'UDHARO_OVERPAYMENT'
        );
      }
      // Nepal methods (eSewa/FonePay/QR) may only be recorded when the admin
      // enabled them in Settings > Payments — a stale client must not book
      // sales through a method the shop never configured. For udharo the
      // method that must be enabled is the paid-now tender (only when money
      // is actually collected now); UDHARO itself needs no enablement.
      assertNepalMethodsEnabled(
        settings,
        splitMode
          ? allocations.map((a) => a.method)
          : verifiedTerminal
            ? []
            : udharoMode
              ? body.amountPaid > 0
                ? [body.udharoPaidMethod || 'CASH']
                : []
              : [body.paymentMethod]
      );
      if (verifiedTerminal) {
        // With split tender the terminal only has to cover the CARD
        // allocation; otherwise it must cover the whole payable as before.
        const cardAllocation = allocations.find((a) => a.method === 'CARD')?.amount;
        const required = splitMode && cardAllocation != null ? cardAllocation : payable;
        if (verifiedTerminal.amount + 0.005 < required) {
          throw httpError(`Card payment (${verifiedTerminal.amount}) is less than the bill (${required})`, 402);
        }
      }
      const paymentMethod = splitMode
        ? allocations.length === 1
          ? allocations[0].method
          : 'SPLIT'
        : verifiedTerminal
          ? 'CARD'
          : body.paymentMethod;
      // Non-cash tenders are paid in full by definition (amountPaid is not
      // consulted); cash and udharo collect exactly amountPaid now, with any
      // shortfall becoming due (cash excess is change; udharo excess was
      // rejected above, so its changeDue is always 0).
      const tenderedCash =
        paymentMethod === 'CASH' || udharoMode ? body.amountPaid : payable + duePaidIntent;
      const settled = allocateTender({ payable, grossRefund, duePaidIntent, tenderedCash, payments: splitMode ? allocations : undefined });
      const { amountPaid, previousDuePaid, changeDue, refundValue, dueAmount } = settled;
      // InvoicePayment rows: split records per-method applied amounts (cash
      // net of change); a single-method sale records one row for the applied
      // total (goods + old due cleared), skipped when nothing was applied.
      // Udharo's row carries the paid-now tender (udharoPaidMethod), never
      // 'UDHARO' — collected-money reports sum these rows, so the due
      // portion stays out of cash/card/etc. and only money actually
      // received now is counted, under its real method.
      const appliedTotal = round2(amountPaid + previousDuePaid);
      const paymentRows = splitMode
        ? settled.appliedPayments
        : appliedTotal > 0
          ? [{ method: udharoMode ? body.udharoPaidMethod || 'CASH' : paymentMethod, amount: appliedTotal }]
          : [];

      // Foreign-currency tender: record what the customer handed over in
      // their currency at the server's own rate.
      let fxFields = {};
      if (body.payCurrency && body.payCurrency !== settings.currencyCode) {
        const rate = parseRates(settings)[body.payCurrency];
        if (!rate) throw httpError(`No exchange rate set for ${body.payCurrency}`, 400);
        fxFields = { payCurrency: body.payCurrency, payRate: rate, payAmount: round2(amountPaid / rate) };
      }
      // Paying short of the net payable becomes a new due — needs a customer.
      if (dueAmount > 0 && !customer) {
        throw httpError(
          'A customer (with phone number) is required to record a due/partial-payment amount',
          400,
          'DUE_CUSTOMER_REQUIRED'
        );
      }
      // Credit limit (CREDIT-001): enforced server-side on every udharo
      // sale, POS and API alike. Admins are bound too — raise the limit
      // on the customer instead of overriding at the till.
      if (dueAmount > 0 && customer) {
        const newTotalDue = round2(customer.totalDue + dueAmount - previousDuePaid);
        const breach = creditLimitBreach(customer, customer.totalDue, newTotalDue);
        if (breach) throw creditLimitError(customer, breach);
      }
      const dueDate = dueAmount > 0 && customer
        ? resolveDueDate({ explicit: body.dueDate, customer })
        : null;

      const openShift = ctx.user ? await tx.shift.findFirst({ where: { userId: ctx.user.id, closedAt: null }, select: { id: true } }) : null;
      const { invoiceNumber, fiscalYear, billSeq } = await nextInvoiceNumber(tx, settings);
      const mode = billingMode(settings);
      const created = await tx.invoice.create({
        data: {
          invoiceNumber,
          customerId: customer?.id ?? null,
          customerName: body.customerName || customer?.name || 'Walk-in Customer',
          customerPhone: body.customerPhone || null,
          subtotal: computed.subtotal,
          discountType: computed.discountType,
          discountValue: computed.discountValue,
          discountAmount: computed.discountAmount,
          taxAmount: computed.taxAmount,
          loyaltyDiscount: computed.loyaltyDiscount,
          totalAmount: computed.totalAmount,
          paymentMethod,
          paymentRef: verifiedTerminal?.id ?? null,
          customerGstin: body.customerGstin || null,
          customerAddress: buyerAddress || null,
          customerPan: buyerPan || null,
          // Snapshot whenever a PAN is configured, independent of mode,
          // so reprints keep the PAN even if settings change later.
          sellerPan: settings.panNumber || null,
          isVatInvoice: mode === 'vat',
          fiscalYear,
          billSeq,
          ...fxFields,
          amountPaid,
          changeDue,
          dueAmount,
          dueDate,
          previousDuePaid,
          returnValue,
          creditApplied,
          refundValue,
          refundMode,
          pointsRedeemed: computed.pointsRedeemed,
          pointsEarned: computed.pointsEarned,
          source: ctx.source || 'POS',
          checkoutKey: body.checkoutKey ?? null,
          externalRef: body.externalRef ?? null,
          apiKeyId: ctx.apiKeyId ?? null,
          cashierName: ctx.cashierName ?? null,
          note: body.note?.trim() ? body.note.trim().slice(0, 500) : null,
          shiftId: openShift?.id ?? null,
          items: { create: computed.items.map((it, i) => ({ ...it, hsCode: lines[i].product.hsn || null, warrantyMonths: lines[i].product.warrantyMonths || 0, costPrice: lines[i].product.purchasePrice || 0, variantId: lines[i].variant?.id ?? null, variantLabel: variantLabel(lines[i].variant) })) },
        },
        include: { items: true },
      });
      if (paymentRows.length > 0) {
        await tx.invoicePayment.createMany({
          data: paymentRows.map((r) => ({ invoiceId: created.id, method: r.method, amount: r.amount })),
        });
      }
      created.payments = await tx.invoicePayment.findMany({ where: { invoiceId: created.id }, orderBy: { id: 'asc' } });

      // Spain VERI*FACTU: the sale's fiscal record is written in this same transaction, so a bill is never issued
      // without it (and a failure to produce it rolls the whole bill back).
      await verifactu.recordSale(tx, settings, created);

      await recordSerialMovements(tx, { serialPlan, returnSerials, lines, created, invoiceNumber });
      // Unique unit QR: sold pieces leave the available pool automatically;
      // returned pieces go back (RETURNED) or aside (DAMAGED).
      await recordUnitSales(tx, { unitPlan, items: body.items, created });
      for (const ru of returnUnits) await recordUnitReturns(tx, ru);

      if (previousDuePaid > 0) {
        await tx.customerDuePayment.create({
          data: { customerId: customer.id, amount: previousDuePaid, note: `Bill ${invoiceNumber}`, createdById: ctx.user?.id ?? null, createdByName: ctx.user?.name ?? ctx.cashierName ?? null },
        });
      }

      await persistReturns(tx, { returnRecords, refundValue, refundMode, invoiceNumber, settings });
      await moveStock(tx, { sold: body.items, restock, restockVariants, invoiceId: created.id, invoiceNumber, user: ctx.user || null });

      if (customer) {
        await updateCustomerBalances(tx, { customer, computed, dueAmount, previousDuePaid, refundMode, refundValue, creditApplied });
      }

      return { created, restockProductIds: [...restock.keys()] };
    });

    const { created: invoice, restockProductIds } = result;

    // Linked storefront webhooks (stock changed) — outside the transaction and
    // never awaited; see lib/webhooks.js.
    const touched = [...new Set([...body.items.map((i) => i.productId), ...restockProductIds])];
    if (touched.length > 0) {
      prisma.product
        .findMany({ where: { id: { in: touched }, sku: { not: null } } })
        .then((products) => notifyStockChange(products.map((p) => ({ sku: p.sku, stock: p.stock }))))
        .catch((err) => console.error('post-checkout stock webhook lookup failed', err));
    }
    return { invoice, deduplicated: false };
  }
}

module.exports = { checkoutSchema, performCheckout };
