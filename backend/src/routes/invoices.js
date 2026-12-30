const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin, requirePerm, requirePasswordConfirm, verifyPassword, hasPerm } = require('../middleware/auth');
const { getSettings } = require('../lib/settings');
const { round2 } = require('../lib/pricing');
const { checkoutSchema, performCheckout } = require('../lib/checkout');

const { invoiceFor } = require('../lib/serialize');
const { csvCell } = require('../lib/format');
const { recordMovement } = require('../lib/stockMovements');
const { releaseInvoiceUnits } = require('../lib/unitCodes');
const { normalizeHeldItems, holdExpiry, serializeHold, MAX_HELD_PER_USER } = require('../lib/heldCarts');
const { audit } = require('../lib/audit');
const router = express.Router();
router.use(requireAuth);

// POST /api/invoices — finalize a sale (see lib/checkout.js: everything
// money-related is computed server-side; fully transactional).
router.post('/', async (req, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const body = parsed.data;

  // Step-up re-auth: only a bill that actually returns/refunds something
  // needs the password re-confirmed — the overwhelming majority of
  // checkouts are plain sales and must not be interrupted by this.
  // Spending a customer's store credit / loyalty points, or putting a
  // sale on udharo, needs the customers right (audit 70) — matched by
  // phone alone, these move someone else's money. Default cashiers hold
  // 'customers'; removing it now actually closes this too.
  if ((body.creditApplied > 0 || body.pointsRedeemed > 0 || body.paymentMethod === 'UDHARO' || body.duePaid > 0)
      && !hasPerm(req.user, 'customers')) {
    return res.status(403).json({ error: "You don't have permission to use customer credit, points or udharo", code: 'PERMISSION_DENIED' });
  }
  if (body.returns.length > 0) {
    if (!hasPerm(req.user, 'returns')) return res.status(403).json({ error: "You don't have permission to process returns", code: 'PERMISSION_DENIED' });
    const ok = await verifyPassword(req.user.id, req.body?.confirmPassword, req);
    if (!ok) {
      return res.status(401).json({ error: 'Confirm your password to process this refund', code: 'PASSWORD_CONFIRM_REQUIRED' });
    }
  }

  try {
    const { invoice } = await performCheckout(body, { source: 'POS', cashierName: req.user.name, user: req.user });
    res.status(201).json(invoiceFor(req.user, invoice));
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Checkout failed', ...(err.code && typeof err.code === 'string' && err.code.includes('_') ? { code: err.code } : {}) });
  }
});

// GET /api/invoices — advanced sales filters (SALES-005), all combinable:
// q (invoice/customer/phone/PAN), invoice, customer, cashier, product
// (name or productId), payment method, status, from/to dates, dueOnly,
// minTotal/maxTotal, limit/offset. Plain array reply (existing clients);
// totals ride along when ?withTotals=1 as { invoices, total, totals }.
function salesWhere(query, user) {
  const and = [];
  const q = (query.q || '').toString().trim();
  if (q) {
    and.push({
      OR: [
        { invoiceNumber: { contains: q } },
        { customerName: { contains: q } },
        { customerPhone: { contains: q } },
        // Searching BY buyer PAN is a bulk-identifier oracle: only staff
        // who may see PANs in bulk (reports) get that field (audit 70).
        ...(hasPerm(user, 'reports') ? [{ customerPan: { contains: q } }] : []),
      ],
    });
  }
  if (query.invoice) and.push({ invoiceNumber: { contains: String(query.invoice).trim() } });
  if (query.customer) {
    const c = String(query.customer).trim();
    and.push({ OR: [{ customerName: { contains: c } }, { customerPhone: { contains: c } }] });
  }
  if (query.customerId) and.push({ customerId: Number(query.customerId) || -1 });
  if (query.cashier) and.push({ cashierName: { contains: String(query.cashier).trim() } });
  if (query.payment) and.push({ paymentMethod: String(query.payment).trim().toUpperCase() });
  if (query.status) and.push({ status: String(query.status).trim().toUpperCase() });
  if (query.product) {
    const prod = String(query.product).trim();
    and.push({
      items: {
        some: /^\d+$/.test(prod)
          ? { OR: [{ productId: Number(prod) }, { name: { contains: prod } }] }
          : { name: { contains: prod } },
      },
    });
  }
  if (query.from || query.to) {
    const createdAt = {};
    if (query.from) createdAt.gte = new Date(String(query.from));
    if (query.to) {
      const to = new Date(String(query.to));
      // A bare date means "through that day", not midnight at its start.
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(query.to))) to.setHours(23, 59, 59, 999);
      createdAt.lte = to;
    }
    and.push({ createdAt });
  }
  if (['1', 'true'].includes(String(query.dueOnly))) and.push({ dueAmount: { gt: 0 } });
  const minTotal = Number(query.minTotal);
  const maxTotal = Number(query.maxTotal);
  if (query.minTotal !== undefined && Number.isFinite(minTotal)) and.push({ totalAmount: { gte: minTotal } });
  if (query.maxTotal !== undefined && Number.isFinite(maxTotal)) and.push({ totalAmount: { lte: maxTotal } });
  return and.length ? { AND: and } : undefined;
}

router.get('/', async (req, res) => {
  const where = salesWhere(req.query, req.user);
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const rows = await prisma.invoice.findMany({
    where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit, skip: offset,
  });
  // Bulk list never carries buyer PAN/address to staff without the
  // reports right (audit 70; single-bill detail/reprint still shows the
  // PAN printed on that bill). The withTotals aggregate over ALL matching
  // history is likewise reports data — other staff get totals for the
  // page they can already see, so the Sales screen keeps working.
  const canReports = hasPerm(req.user, 'reports');
  const invoices = canReports ? rows : rows.map(({ customerPan, customerAddress, ...rest }) => rest);
  if (['1', 'true'].includes(String(req.query.withTotals))) {
    if (!canReports) {
      const page = rows.filter((i) => i.status !== 'CANCELLED');
      return res.json({
        invoices, total: rows.length, limit, offset,
        totals: {
          totalAmount: round2(page.reduce((s, i) => s + i.totalAmount, 0)),
          dueAmount: round2(page.reduce((s, i) => s + i.dueAmount, 0)),
          amountPaid: round2(page.reduce((s, i) => s + i.amountPaid, 0)),
        },
      });
    }
    const [total, agg] = await Promise.all([
      prisma.invoice.count({ where }),
      prisma.invoice.aggregate({
        where: { AND: [where || {}, { status: { not: 'CANCELLED' } }] },
        _sum: { totalAmount: true, dueAmount: true, amountPaid: true },
      }),
    ]);
    return res.json({
      invoices, total, limit, offset,
      totals: {
        totalAmount: round2(agg._sum.totalAmount || 0),
        dueAmount: round2(agg._sum.dueAmount || 0),
        amountPaid: round2(agg._sum.amountPaid || 0),
      },
    });
  }
  res.json(invoices);
});

// GET /api/invoices/summary — dashboard totals for today. DB aggregates
// only (audit 66 #7): the old version loaded every invoice from today into
// JS just to sum them.
router.get('/summary', requirePerm('reports'), async (req, res) => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  // Cancelled bills keep their number in the list but never count as sales.
  const [todays, all] = await Promise.all([
    prisma.invoice.aggregate({
      where: { createdAt: { gte: start }, status: { not: 'CANCELLED' } },
      _sum: { totalAmount: true }, _count: true,
    }),
    prisma.invoice.aggregate({ where: { status: { not: 'CANCELLED' } }, _sum: { totalAmount: true }, _count: true }),
  ]);
  res.json({
    todaysCount: todays._count,
    todaysRevenue: round2(todays._sum.totalAmount || 0),
    totalSales: all._count,
    totalRevenue: round2(all._sum.totalAmount || 0),
  });
});

// Calendar-day key in the server's local timezone. Using toISOString().slice(0, 10)
// here would convert to UTC first — in any timezone ahead of UTC (e.g. IST,
// UTC+5:30) that silently shifts "today" back a day, so a bucket built from
// local midnight and a bucket looked up from an invoice's own timestamp would
// key to DIFFERENT dates and every invoice would land outside the whole
// window (see git history for the bug this replaced: every invoice missed
// every bucket, so the trend chart always showed "not enough sales").
function localDateKey(d) {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

// GET /api/invoices/analytics — feeds the dashboard charts: revenue trend
// over the last 14 days, top-selling products, and payment method mix.
// Aggregates run in the DB (audit 66 #7): one bounded aggregate per trend
// day instead of loading 14 days of invoice rows into JS, and the
// top-items / payment-mix groupBys are bounded to the last 90 days
// instead of scanning all history on every dashboard load.
const ANALYTICS_RANGE_DAYS = 90;
router.get('/analytics', requirePerm('reports'), async (req, res) => {
  const since = new Date();
  since.setDate(since.getDate() - 13);
  since.setHours(0, 0, 0, 0);
  const rangeStart = new Date();
  rangeStart.setDate(rangeStart.getDate() - (ANALYTICS_RANGE_DAYS - 1));
  rangeStart.setHours(0, 0, 0, 0);

  const dayAggs = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(since);
    d.setDate(d.getDate() + i);
    const next = new Date(d);
    next.setDate(next.getDate() + 1);
    return prisma.invoice.aggregate({
      where: { createdAt: { gte: d, lt: next }, status: { not: 'CANCELLED' } },
      _sum: { totalAmount: true }, _count: true,
    });
  });
  const [trendAggs, topItems, byMethod] = await Promise.all([
    Promise.all(dayAggs),
    prisma.invoiceItem.groupBy({
      by: ['productId', 'name'],
      where: { invoice: { status: { not: 'CANCELLED' }, createdAt: { gte: rangeStart } } },
      _sum: { quantity: true, total: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 10,
    }),
    prisma.invoice.groupBy({
      by: ['paymentMethod'],
      where: { status: { not: 'CANCELLED' }, createdAt: { gte: rangeStart } },
      _sum: { totalAmount: true },
      _count: true,
    }),
  ]);

  const trend = trendAggs.map((agg, i) => {
    const d = new Date(since);
    d.setDate(d.getDate() + i);
    return { date: localDateKey(d), revenue: round2(agg._sum.totalAmount || 0), count: agg._count };
  });

  res.json({
    trend,
    topProducts: topItems.map((t) => ({
      name: t.name,
      quantity: t._sum.quantity || 0,
      revenue: round2(t._sum.total || 0),
    })),
    paymentMethods: byMethod.map((m) => ({
      method: m.paymentMethod,
      count: m._count,
      revenue: round2(m._sum.totalAmount || 0),
    })),
    // Top products / payment mix cover this many days (trend is 14).
    rangeDays: ANALYTICS_RANGE_DAYS,
  });
});

// GET /api/invoices/export.csv?from=&to= — one row per invoice. Defaults to
// all invoices; from/to (ISO dates) narrow the range for a period report.
// Streamed in bounded id-cursor batches (audit 66 #6): the old version
// loaded every invoice and built the whole CSV string in memory, which
// grows without bound as the shop's history does. Newest first (id desc
// tracks creation order).
const EXPORT_BATCH = 500;
router.get('/export.csv', requirePerm('reports'), async (req, res) => {
  const where = {};
  if (req.query.from || req.query.to) {
    where.createdAt = {};
    if (req.query.from) {
      const from = new Date(String(req.query.from));
      if (Number.isNaN(from.getTime())) return res.status(400).json({ error: 'from must be a valid date' });
      where.createdAt.gte = from;
    }
    if (req.query.to) {
      const to = new Date(String(req.query.to));
      if (Number.isNaN(to.getTime())) return res.status(400).json({ error: 'to must be a valid date' });
      where.createdAt.lte = to;
    }
  }
  const header = [
    'Invoice Number', 'Date', 'Customer', 'Phone', 'Payment Method',
    'Subtotal', 'Discount', 'Tax', 'Loyalty Discount', 'Total',
    'Amount Paid', 'Change Due', 'Status', 'Fiscal Year',
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="sales-export-${new Date().toISOString().slice(0, 10)}.csv"`);
  let rows = 0;
  let cursorId = null;
  let aborted = false;
  req.on('close', () => { aborted = true; });
  const write = async (chunk) => {
    if (aborted) return;
    if (!res.write(chunk)) await new Promise((resolve) => res.once('drain', resolve));
  };
  try {
    await write(`${header.map(csvCell).join(',')}\r\n`);
    for (;;) {
      if (aborted) break;
      const batch = await prisma.invoice.findMany({
        where: cursorId == null ? where : { AND: [where, { id: { lt: cursorId } }] },
        orderBy: { id: 'desc' },
        take: EXPORT_BATCH,
        select: {
          id: true, invoiceNumber: true, createdAt: true, customerName: true,
          customerPhone: true, paymentMethod: true, subtotal: true,
          discountAmount: true, taxAmount: true, loyaltyDiscount: true,
          totalAmount: true, amountPaid: true, changeDue: true, status: true,
          fiscalYear: true,
        },
      });
      if (batch.length === 0) break;
      cursorId = batch[batch.length - 1].id;
      rows += batch.length;
      const chunk = batch.map((inv) => [
        inv.invoiceNumber,
        new Date(inv.createdAt).toISOString(),
        inv.customerName,
        inv.customerPhone || '',
        inv.paymentMethod,
        inv.subtotal,
        inv.discountAmount,
        inv.taxAmount,
        inv.loyaltyDiscount,
        inv.totalAmount,
        inv.amountPaid,
        inv.changeDue,
        inv.status || 'COMPLETED',
        inv.fiscalYear || '',
      ].map(csvCell).join(',')).join('\r\n');
      await write(`${chunk}\r\n`);
      if (batch.length < EXPORT_BATCH) break;
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) return res.status(500).json({ error: 'Export failed' });
  }
  audit(req, 'export.invoices', 'Invoice', null, { rows, from: req.query.from || null, to: req.query.to || null });
  if (!aborted) res.end();
});

// POST /api/invoices/:id/cancel — cancel a bill (admin + password + reason).
// Nepal billing rule: the bill number is never reused or deleted; the bill
// stays in the sales list marked CANCELLED and drops out of sales totals.
// Stock, variant stock, serials and customer balances/loyalty are reversed
// in the same transaction. Bills that already carry returns, store credit,
// a refund or an old-due clearance cannot be cancelled (use the return
// flow) because unwinding those would corrupt the audit trail.
const cancelSchema = z.object({ reason: z.string().trim().min(3).max(300) });
router.post('/:id/cancel', requireAdmin, requirePasswordConfirm, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid invoice id' });
  const parsed = cancelSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A cancellation reason is required' });
  try {
    const settings = await getSettings();
    if (settings?.vfEnabled) {
      return res.status(409).json({ error: 'VERI*FACTU bills cannot be cancelled here' });
    }
    const cancelled = await prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id },
        include: { items: true, returns: { select: { id: true } } },
      });
      if (!invoice) throw Object.assign(new Error('Invoice not found'), { status: 404 });
      if (invoice.status === 'CANCELLED') {
        throw Object.assign(new Error(`Bill ${invoice.invoiceNumber} is already cancelled`), { status: 409 });
      }
      if (invoice.returns.length > 0) {
        throw Object.assign(new Error('This bill already has returns — it cannot be cancelled'), { status: 409 });
      }
      if (invoice.returnValue > 0 || invoice.creditApplied > 0 || invoice.refundValue > 0 || invoice.previousDuePaid > 0) {
        throw Object.assign(
          new Error('This bill includes a return, store credit, refund or old-due clearance — use the return flow instead of cancelling'),
          { status: 409 }
        );
      }
      // Restock sold lines (product + variant), with movement history.
      for (const item of invoice.items) {
        const beforeProduct = await tx.product.findUnique({ where: { id: item.productId }, select: { name: true, stock: true } });
        await tx.product.update({ where: { id: item.productId }, data: { stock: { increment: item.quantity } } });
        let beforeVariantStock = null;
        if (item.variantId) {
          const bv = await tx.productVariant.findUnique({ where: { id: item.variantId }, select: { stock: true } });
          beforeVariantStock = bv?.stock ?? null;
          await tx.productVariant.update({ where: { id: item.variantId }, data: { stock: { increment: item.quantity } } });
        }
        if (beforeProduct) {
          await recordMovement(tx, {
            productId: item.productId, productName: beforeProduct.name,
            variantId: item.variantId ?? null, variantLabel: item.variantLabel ?? null,
            type: 'CANCEL', previousStock: beforeProduct.stock, newStock: beforeProduct.stock + item.quantity,
            previousVariantStock: beforeVariantStock,
            newVariantStock: beforeVariantStock == null ? null : beforeVariantStock + item.quantity,
            reason: `Bill cancelled: ${parsed.data.reason}`,
            referenceType: 'INVOICE', referenceId: invoice.id, referenceLabel: invoice.invoiceNumber,
            user: req.user,
          });
        }
      }
      // Serials sold on this bill go back to RETURNED with an audit event.
      const itemIds = invoice.items.map((i) => i.id);
      const serials = itemIds.length
        ? await tx.serialUnit.findMany({ where: { invoiceItemId: { in: itemIds }, status: 'SOLD' } })
        : [];
      await releaseInvoiceUnits(tx, itemIds);
      for (const unit of serials) {
        await tx.serialUnit.update({ where: { id: unit.id }, data: { status: 'RETURNED' } });
        await tx.serialEvent.create({
          data: { serialId: unit.id, type: 'CANCEL', invoiceId: invoice.id, note: `Bill ${invoice.invoiceNumber} cancelled` },
        });
      }
      // Reverse customer running balances + loyalty (JS-rounded, same as
      // checkout, so no float residue is left behind).
      if (invoice.customerId) {
        const customer = await tx.customer.findUnique({ where: { id: invoice.customerId } });
        if (customer) {
          await tx.customer.update({
            where: { id: customer.id },
            data: {
              loyaltyPoints: Math.max(0, customer.loyaltyPoints - invoice.pointsEarned + invoice.pointsRedeemed),
              totalSpent: round2(Math.max(0, customer.totalSpent - invoice.totalAmount)),
              totalDue: round2(Math.max(0, customer.totalDue - invoice.dueAmount)),
              visits: Math.max(0, customer.visits - 1),
            },
          });
        }
      }
      return tx.invoice.update({
        where: { id: invoice.id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledBy: req.user.name,
          cancelReason: parsed.data.reason,
        },
        include: { items: true },
      });
    });
    audit(req, 'invoice.cancel', 'Invoice', cancelled.id, { invoiceNumber: cancelled.invoiceNumber, totalAmount: cancelled.totalAmount, reason: parsed.data.reason });
    res.json(invoiceFor(req.user, cancelled));
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Cancel failed' });
  }
});


// ---- Held / parked carts (SALES-001) -------------------------------------
// Multiple named holds per till user (admins see all). Resume is a claim:
// only one resume wins, expired holds cannot resume, and the returned items
// are re-priced/re-checked against live catalog + stock so the POS never
// bills stale prices or vanished products.
const wrapHeld = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Held cart request failed' });
  }
};
const heldId = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw Object.assign(new Error('Invalid held cart id'), { status: 400 });
  return id;
};
async function findOwnHold(req, id) {
  const hold = await prisma.heldCart.findUnique({ where: { id } });
  if (!hold) throw Object.assign(new Error('Held cart not found'), { status: 404 });
  if (req.user.role !== 'admin' && hold.createdById !== req.user.id) {
    throw Object.assign(new Error('This held cart belongs to another cashier'), { status: 403 });
  }
  return hold;
}

router.post('/held-carts', wrapHeld(async (req, res) => {
  const items = normalizeHeldItems(req.body?.items);
  const name = typeof req.body?.name === 'string' && req.body.name.trim()
    ? req.body.name.trim().slice(0, 80)
    : (req.body?.customerName ? String(req.body.customerName).trim().slice(0, 80) : `Hold ${new Date().toLocaleTimeString()}`);
  const active = await prisma.heldCart.count({
    where: { createdById: req.user.id, status: 'HELD', expiresAt: { gt: new Date() } },
  });
  if (active >= MAX_HELD_PER_USER) {
    throw Object.assign(new Error(`You already have ${MAX_HELD_PER_USER} held carts — resume or discard one first`), { status: 409 });
  }
  // Estimated total from live catalog prices (display only).
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    include: { variants: true },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  let estimatedTotal = 0;
  for (const it of items) {
    const product = byId.get(it.productId);
    if (!product) throw Object.assign(new Error(`Product ${it.productId} not found`), { status: 404 });
    const variant = it.variantId ? product.variants.find((v) => v.id === it.variantId) : null;
    if (it.variantId && !variant) throw Object.assign(new Error(`Variant ${it.variantId} does not belong to "${product.name}"`), { status: 400 });
    estimatedTotal = round2(estimatedTotal + (variant?.sellingPrice ?? product.sellingPrice) * it.quantity);
  }
  const hold = await prisma.heldCart.create({
    data: {
      name,
      customerName: typeof req.body?.customerName === 'string' ? req.body.customerName.trim().slice(0, 160) || null : null,
      customerPhone: typeof req.body?.customerPhone === 'string' ? req.body.customerPhone.trim().slice(0, 30) || null : null,
      itemsJson: JSON.stringify(items),
      itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
      estimatedTotal,
      note: typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) || null : null,
      expiresAt: holdExpiry(req.body?.holdHours),
      createdById: req.user.id, createdByName: req.user.name,
    },
  });
  res.status(201).json(serializeHold(hold));
}));

router.get('/held-carts', wrapHeld(async (req, res) => {
  const includeExpired = ['1', 'true'].includes(String(req.query.includeExpired));
  const holds = await prisma.heldCart.findMany({
    where: {
      status: 'HELD',
      ...(req.user.role === 'admin' ? {} : { createdById: req.user.id }),
      ...(includeExpired ? {} : { expiresAt: { gt: new Date() } }),
    },
    orderBy: { createdAt: 'desc' }, take: 200,
  });
  res.json({ holds: holds.map((h) => serializeHold(h)), count: holds.length });
}));

// POST /api/invoices/held-carts/:id/resume — claim + revalidate.
router.post('/held-carts/:id/resume', wrapHeld(async (req, res) => {
  const id = heldId(req);
  const hold = await findOwnHold(req, id);
  if (hold.status !== 'HELD') throw Object.assign(new Error(`This cart was already ${hold.status.toLowerCase()}`), { status: 409 });
  if (new Date(hold.expiresAt).getTime() <= Date.now()) {
    throw Object.assign(new Error('This held cart has expired — start a fresh bill'), { status: 409, code: 'HOLD_EXPIRED' });
  }
  const claimed = await prisma.heldCart.updateMany({
    where: { id, status: 'HELD', expiresAt: { gt: new Date() } },
    data: { status: 'RESUMED', resumedById: req.user.id, resumedByName: req.user.name, resumedAt: new Date() },
  });
  if (claimed.count !== 1) throw Object.assign(new Error('This held cart was just resumed or expired'), { status: 409 });
  const items = JSON.parse(hold.itemsJson);
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } }, include: { variants: true },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = items.map((it) => {
    const product = byId.get(it.productId);
    if (!product) return { ...it, available: false, problem: 'Product no longer exists' };
    const variant = it.variantId ? product.variants.find((v) => v.id === it.variantId) : null;
    if (it.variantId && !variant) return { ...it, name: product.name, available: false, problem: 'Variant no longer exists' };
    const stock = variant ? variant.stock : product.stock;
    return {
      ...it, name: product.name,
      price: variant?.sellingPrice ?? product.sellingPrice,
      stock, available: stock >= it.quantity,
      problem: stock >= it.quantity ? null : `Only ${stock} in stock`,
    };
  });
  const fresh = await prisma.heldCart.findUnique({ where: { id } });
  res.json({ hold: serializeHold(fresh), items: lines, allAvailable: lines.every((l) => l.available) });
}));

router.delete('/held-carts/:id', wrapHeld(async (req, res) => {
  const id = heldId(req);
  const hold = await findOwnHold(req, id);
  if (hold.status !== 'HELD') throw Object.assign(new Error(`This cart was already ${hold.status.toLowerCase()}`), { status: 409 });
  const discarded = await prisma.heldCart.update({ where: { id }, data: { status: 'DISCARDED' } });
  res.json(serializeHold(discarded));
}));

// PATCH /api/invoices/:id/note — edit bill note after sale (admin/manager, audited).
router.patch('/:id/note', async (req, res) => {
  if (!['admin', 'manager'].includes(req.user?.role)) {
    return res.status(403).json({ error: 'Only admin or manager can edit a bill note', code: 'PERMISSION_DENIED' });
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid invoice id' });
  const parsed = z.object({ note: z.string().trim().max(500).optional().or(z.literal('')) }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Note must be 500 characters or less' });
  const existing = await prisma.invoice.findUnique({ where: { id }, select: { id: true, invoiceNumber: true, note: true } });
  if (!existing) return res.status(404).json({ error: 'Invoice not found' });
  const note = parsed.data.note?.trim() ? parsed.data.note.trim() : null;
  const updated = await prisma.invoice.update({ where: { id }, data: { note }, include: { items: true } });
  audit(req, 'invoice.note', 'Invoice', id, { invoiceNumber: existing.invoiceNumber, from: existing.note, to: note });
  res.json(invoiceFor(req.user, updated));
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid invoice id' });
  const invoice = await prisma.invoice.findUnique({ where: { id }, include: { items: true } });
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  res.json(invoiceFor(req.user, invoice));
});

module.exports = router;
