const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requirePerm, isManagerOrAdmin } = require('../middleware/auth');
const { saveEntityImage, serveEntityImage } = require('../lib/entityImages');
const { audit } = require('../lib/audit');
const { round2 } = require('../lib/pricing');
const { qtySchema, r3 } = require('../lib/qty');
const { buildPurchaseOrderPdf } = require('../lib/pdfPurchaseOrder');

const { getSettings } = require('../lib/settings');
const { generateForStockIncrease } = require('../lib/unitCodes');
const { httpError, safeFilename } = require('../lib/http');
const { PURCHASE_ORDER_STATUS, PURCHASE_ORDER_STATUSES, isPurchaseOrderClosed } = require('../lib/statuses');
const { recordMovement } = require('../lib/stockMovements');
const router = express.Router();
router.use(requireAuth, requirePerm('purchasing'));

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Request failed' });
  }
};
const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw httpError('Invalid id');
  return id;
};

// ---- suppliers ----
const supplierSchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  email: z.string().trim().max(200).optional().or(z.literal('')),
  address: z.string().trim().max(300).optional().or(z.literal('')),
  gstin: z.string().trim().max(20).optional().or(z.literal('')),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
  // Transient photo: data URL to set/replace, null to remove (manager/admin).
  image: z.string().max(1_200_000).nullable().optional(),
});
// Supplier photo bytes (staff with purchasing access can view).
router.get('/suppliers/image/:name', serveEntityImage);
router.get('/suppliers', wrap(async (req, res) => res.json(await prisma.supplier.findMany({ orderBy: { name: 'asc' } }))));
// Photo set/replace/remove is manager/admin; returns data with imageFile.
function supplierData(req, parsed) {
  const { image, ...data } = parsed;
  if (image !== undefined) {
    if (!isManagerOrAdmin(req.user)) throw httpError('Only manager or admin can change a supplier photo', 403);
    data.imageFile = image === null ? null : saveEntityImage(image);
  }
  return data;
}
router.post('/suppliers', wrap(async (req, res) => {
  const p = supplierSchema.safeParse(req.body);
  if (!p.success) throw httpError('Invalid input');
  res.status(201).json(await prisma.supplier.create({ data: supplierData(req, p.data) }));
}));
router.put('/suppliers/:id', wrap(async (req, res) => {
  const p = supplierSchema.partial().safeParse(req.body);
  if (!p.success) throw httpError('Invalid input');
  const data = supplierData(req, p.data);
  try {
    const updated = await prisma.supplier.update({ where: { id: idParam(req) }, data });
    if (p.data.image !== undefined) audit(req, 'supplier.photo', 'Supplier', updated.id, { removed: p.data.image === null });
    res.json(updated);
  } catch (e) {
    if (e.status) throw e;
    throw httpError('Supplier not found', 404);
  }
}));
router.delete('/suppliers/:id', wrap(async (req, res) => {
  const id = idParam(req);
  if (await prisma.purchaseOrder.count({ where: { supplierId: id } })) throw httpError('Supplier has purchase orders and cannot be deleted', 409);
  if (await prisma.supplierPayment.count({ where: { supplierId: id } })) throw httpError('Supplier has payment history and cannot be deleted', 409);
  await prisma.product.updateMany({ where: { supplierId: id }, data: { supplierId: null } });
  await prisma.supplier.delete({ where: { id } }).catch(() => { throw httpError('Supplier not found', 404); });
  res.status(204).end();
}));

// ---- supplier payable book ("supplier lai kati tirna baki") ----
// Payable is DERIVED, never stored: sum(totalCost of non-cancelled POs)
// minus sum(SupplierPayment rows). A negative payable is an advance paid
// to the supplier. PurchaseOrder.paidAmount mirrors the payments allocated
// to that order (invariant maintained in recordSupplierPayment below), so
// per-order due = totalCost - paidAmount always agrees with the book.
const PAYMENT_METHODS = ['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR', 'BANK'];
const orderDue = (o) => round2(o.totalCost - (o.paidAmount || 0));
const withDue = (o) => (o ? { ...o, dueAmount: orderDue(o) } : o);

async function supplierPayable(supplierId, db = prisma) {
  const [orders, payments] = await Promise.all([
    db.purchaseOrder.findMany({
      where: { supplierId, status: { not: 'CANCELLED' } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    db.supplierPayment.aggregate({ where: { supplierId }, _sum: { amount: true }, _count: true }),
  ]);
  const totalPurchases = round2(orders.reduce((sum, o) => sum + o.totalCost, 0));
  const totalPaid = round2(payments._sum.amount || 0);
  const payable = round2(totalPurchases - totalPaid);
  const unpaid = orders.filter((o) => orderDue(o) > 0.004);
  return {
    totalPurchases,
    totalPaid,
    payable,
    dueAmount: Math.max(0, payable),
    advanceAmount: Math.max(0, round2(-payable)),
    ordersCount: orders.length,
    unpaidOrders: unpaid.length,
    oldestDueDate: unpaid.length ? unpaid[0].createdAt : null,
    orders,
  };
}

// Records a payment to a supplier, allocating it to purchase orders:
// the named order first (when purchaseOrderId is given), then oldest
// unpaid orders (FIFO). Any excess over everything due becomes an
// unallocated advance row. One SupplierPayment row per allocation, and
// each order's paidAmount is bumped in the same transaction.
async function recordSupplierPayment(tx, { supplierId, amount, method, note, purchaseOrderId, user }) {
  let remaining = round2(amount);
  const rows = [];
  const allocate = async (order, alloc) => {
    const row = await tx.supplierPayment.create({
      data: {
        supplierId, purchaseOrderId: order?.id ?? null, amount: alloc, method,
        note: note || null, createdById: user?.id ?? null, createdByName: user?.name ?? null,
      },
    });
    if (order) {
      await tx.purchaseOrder.update({
        where: { id: order.id },
        data: { paidAmount: round2((order.paidAmount || 0) + alloc) },
      });
      order.paidAmount = round2((order.paidAmount || 0) + alloc);
    }
    rows.push(row);
    remaining = round2(remaining - alloc);
  };
  const unpaid = await tx.purchaseOrder.findMany({
    where: { supplierId, status: { not: 'CANCELLED' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (purchaseOrderId) {
    const named = unpaid.find((o) => o.id === purchaseOrderId);
    if (!named) throw httpError('Purchase order not found for this supplier (or it is cancelled)', 404);
    const alloc = Math.min(remaining, orderDue(named));
    if (alloc > 0) await allocate(named, alloc);
  }
  for (const order of unpaid) {
    if (remaining <= 0) break;
    const alloc = Math.min(remaining, orderDue(order));
    if (alloc > 0) await allocate(order, alloc);
  }
  if (remaining > 0) await allocate(null, remaining); // advance
  return rows;
}

// GET /api/purchasing/suppliers/payables?onlyDue=1 — every supplier with
// their payable balance, biggest due first. (Declared before
// /suppliers/:id/* so "payables" is never read as an id.)
router.get('/suppliers/payables', wrap(async (req, res) => {
  const suppliers = await prisma.supplier.findMany({ orderBy: { name: 'asc' } });
  const rows = [];
  for (const supplier of suppliers) {
    const { orders, ...balance } = await supplierPayable(supplier.id);
    rows.push({ ...supplier, ...balance });
  }
  rows.sort((a, b) => b.payable - a.payable);
  const visible = req.query.onlyDue === '1' || req.query.onlyDue === 'true' ? rows.filter((r) => r.payable > 0.004) : rows;
  res.json({
    suppliers: visible,
    totalPayable: round2(rows.reduce((s, r) => s + Math.max(0, r.payable), 0)),
    totalAdvance: round2(rows.reduce((s, r) => s + r.advanceAmount, 0)),
    count: visible.length,
  });
}));

// GET /api/purchasing/suppliers/:id/payable — one supplier + unpaid orders.
router.get('/suppliers/:id/payable', wrap(async (req, res) => {
  const id = idParam(req);
  const supplier = await prisma.supplier.findUnique({ where: { id } });
  if (!supplier) throw httpError('Supplier not found', 404);
  const { orders, ...balance } = await supplierPayable(id);
  res.json({
    supplier: { ...supplier, ...balance },
    ...balance,
    unpaidOrdersList: orders.filter((o) => orderDue(o) > 0.004).map(withDue),
    orders: orders.map(withDue),
  });
}));

const supplierPaymentSchema = z.object({
  amount: z.number().positive().max(100_000_000),
  method: z.enum(PAYMENT_METHODS).default('CASH'),
  note: z.string().trim().max(300).optional().or(z.literal('')),
  purchaseOrderId: z.number().int().positive().optional(),
});

// POST /api/purchasing/suppliers/:id/payments — record money paid to the
// supplier. Overpaying is allowed and becomes an advance.
router.post('/suppliers/:id/payments', wrap(async (req, res) => {
  const id = idParam(req);
  const p = supplierPaymentSchema.safeParse(req.body);
  if (!p.success) throw httpError('Invalid input');
  const result = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id } });
    if (!supplier) throw httpError('Supplier not found', 404);
    const payments = await recordSupplierPayment(tx, {
      supplierId: id, amount: p.data.amount, method: p.data.method,
      note: p.data.note || null, purchaseOrderId: p.data.purchaseOrderId, user: req.user,
    });
    // Cash paid to a supplier leaves the drawer (audit 66 low): record a
    // shift OUT movement like dena/expense payouts. With no open shift,
    // day-summary counts the SupplierPayment row as unshifted cash out.
    let drawerMovement = false;
    if (p.data.method === 'CASH' && req.user) {
      const openShift = await tx.shift.findFirst({ where: { userId: req.user.id, closedAt: null }, select: { id: true } });
      if (openShift) {
        await tx.shiftMovement.create({ data: { shiftId: openShift.id, type: 'OUT', amount: round2(p.data.amount), note: `Supplier payment to ${supplier.name}` } });
        drawerMovement = true;
      }
    }
    const { orders, ...balance } = await supplierPayable(id, tx);
    return { supplier: { ...supplier, ...balance }, payments, drawerMovement, ...balance };
  });
  res.status(201).json({ ...result, payment: result.payments[0] || null, paidAmount: round2(p.data.amount) });
}));

// GET /api/purchasing/suppliers/:id/payments?limit=&offset= — payment history.
router.get('/suppliers/:id/payments', wrap(async (req, res) => {
  const id = idParam(req);
  const supplier = await prisma.supplier.findUnique({ where: { id }, select: { id: true } });
  if (!supplier) throw httpError('Supplier not found', 404);
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const [payments, agg] = await Promise.all([
    prisma.supplierPayment.findMany({
      where: { supplierId: id },
      include: { purchaseOrder: { select: { id: true, number: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit, skip: offset,
    }),
    prisma.supplierPayment.aggregate({ where: { supplierId: id }, _sum: { amount: true }, _count: true }),
  ]);
  res.json({ payments, items: payments, totalPaid: round2(agg._sum.amount || 0), count: agg._count, limit, offset });
}));

// ---- reorder suggestions ----
// Products at/below their reorder point, grouped by supplier, with a
// suggested quantity that brings stock back to twice the reorder point.
router.get('/reorder', wrap(async (req, res) => {
  const rows = await prisma.$queryRaw`
    SELECT p.id, p.name, p.stock, p.reorderPoint, p.purchasePrice, p.unit, p.supplierId, s.name AS supplierName
    FROM Product p LEFT JOIN Supplier s ON s.id = p.supplierId
    WHERE p.reorderPoint > 0 AND p.stock <= p.reorderPoint ORDER BY s.name, p.name`;
  const groups = new Map();
  for (const r of rows) {
    const key = r.supplierId ?? 0;
    const g = groups.get(key) || { supplierId: r.supplierId, supplierName: r.supplierName || 'No supplier set', items: [] };
    g.items.push({ productId: r.id, name: r.name, stock: r.stock, reorderPoint: r.reorderPoint, unit: r.unit, unitCost: r.purchasePrice, suggestedQty: r3(Math.max(r.reorderPoint * 2 - r.stock, 1)) });
    groups.set(key, g);
  }
  res.json([...groups.values()]);
}));

// ---- purchase orders ----
async function nextNumber(tx) {
  const n = await tx.purchaseOrder.count();
  return `PO-${new Date().getFullYear()}-${String(n + 1).padStart(4, '0')}`;
}
const poSchema = z.object({
  supplierId: z.number().int().positive(),
  notes: z.string().trim().max(500).optional(),
  // Money handed over when the order is placed (advance / part payment).
  // Recorded as a SupplierPayment allocated to this order.
  paidAmount: z.number().min(0).max(100_000_000).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  items: z.array(z.object({ productId: z.number().int().positive(), quantity: qtySchema, unitCost: z.number().min(0).max(100_000_000) })).min(1).max(500),
});
router.post('/orders', wrap(async (req, res) => {
  const p = poSchema.safeParse(req.body);
  if (!p.success) throw httpError('Invalid input');
  const order = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({ where: { id: p.data.supplierId } });
    if (!supplier) throw httpError('Supplier not found', 404);
    const products = await tx.product.findMany({ where: { id: { in: p.data.items.map((i) => i.productId) } } });
    const map = new Map(products.map((x) => [x.id, x]));
    const items = p.data.items.map((i) => {
      const prod = map.get(i.productId);
      if (!prod) throw httpError(`Product ${i.productId} not found`, 404);
      return { productId: i.productId, name: prod.name, quantity: i.quantity, unitCost: i.unitCost };
    });
    const totalCost = round2(items.reduce((s, i) => s + i.quantity * i.unitCost, 0));
    const paidAmount = round2(p.data.paidAmount || 0);
    if (paidAmount > totalCost + 0.004) throw httpError('Paid amount cannot exceed the order total');
    const order = await tx.purchaseOrder.create({
      data: { number: await nextNumber(tx), supplierId: supplier.id, notes: p.data.notes || null, totalCost, paidAmount, items: { create: items } },
      include: { items: true, supplier: true },
    });
    if (paidAmount > 0) {
      await tx.supplierPayment.create({
        data: {
          supplierId: supplier.id, purchaseOrderId: order.id, amount: paidAmount,
          method: p.data.paymentMethod || 'CASH', note: `Payment with ${order.number}`,
          createdById: req.user.id, createdByName: req.user.name,
        },
      });
      // Same drawer rule as a standalone supplier payment (see above).
      if ((p.data.paymentMethod || 'CASH') === 'CASH') {
        const openShift = await tx.shift.findFirst({ where: { userId: req.user.id, closedAt: null }, select: { id: true } });
        if (openShift) await tx.shiftMovement.create({ data: { shiftId: openShift.id, type: 'OUT', amount: paidAmount, note: `Supplier payment to ${supplier.name}` } });
      }
    }
    // An earlier overpayment sits as unallocated advance: apply it to this
    // new order (splitting a row when only part is needed) so per-order
    // due and the derived supplier payable stay in agreement.
    let advanceLeft = round2(totalCost - paidAmount);
    if (advanceLeft > 0) {
      const advances = await tx.supplierPayment.findMany({
        where: { supplierId: supplier.id, purchaseOrderId: null },
        orderBy: { id: 'asc' },
      });
      let applied = 0;
      for (const adv of advances) {
        if (advanceLeft <= 0) break;
        const use = Math.min(advanceLeft, adv.amount);
        if (use >= adv.amount - 0.004) {
          await tx.supplierPayment.update({ where: { id: adv.id }, data: { purchaseOrderId: order.id } });
        } else {
          await tx.supplierPayment.update({ where: { id: adv.id }, data: { amount: round2(adv.amount - use) } });
          await tx.supplierPayment.create({
            data: {
              supplierId: supplier.id, purchaseOrderId: order.id, amount: use,
              method: adv.method, note: adv.note, createdById: adv.createdById, createdByName: adv.createdByName,
              // Cash left the drawer on the advance's original day, not
              // the day it was allocated — keep day-end honest.
              createdAt: adv.createdAt,
            },
          });
        }
        applied = round2(applied + use);
        advanceLeft = round2(advanceLeft - use);
      }
      if (applied > 0) {
        order.paidAmount = round2(order.paidAmount + applied);
        await tx.purchaseOrder.update({ where: { id: order.id }, data: { paidAmount: order.paidAmount } });
      }
    }
    return withDue(order);
  });
  res.status(201).json(order);
}));

router.get('/orders', wrap(async (req, res) => {
  const status = PURCHASE_ORDER_STATUSES.includes(req.query.status) ? req.query.status : undefined;
  const orders = await prisma.purchaseOrder.findMany({ where: status ? { status } : undefined, include: { supplier: { select: { name: true } }, _count: { select: { items: true } } }, orderBy: { id: 'desc' }, take: 200 });
  res.json(orders.map(withDue));
}));

router.get('/orders/:id', wrap(async (req, res) => {
  const o = await prisma.purchaseOrder.findUnique({ where: { id: idParam(req) }, include: { items: true, supplier: true, payments: { orderBy: { id: 'desc' } } } });
  if (!o) throw httpError('Not found', 404);
  res.json(withDue(o));
}));

router.get('/orders/:id/pdf', wrap(async (req, res) => {
  const [order, shop] = await Promise.all([prisma.purchaseOrder.findUnique({ where: { id: idParam(req) }, include: { items: true, supplier: true } }), getSettings()]);
  if (!order || !shop) throw httpError('Not found', 404);
  res.type('application/pdf').set('Content-Disposition', `attachment; filename="${safeFilename(`${order.number}.pdf`)}"`).send(await buildPurchaseOrderPdf({ shop, order }));
}));

router.patch('/orders/:id/status', wrap(async (req, res) => {
  const p = z.object({ status: z.enum(['SENT', 'CANCELLED']) }).safeParse(req.body);
  if (!p.success) throw httpError('Invalid status');
  const o = await prisma.purchaseOrder.findUnique({ where: { id: idParam(req) } });
  if (!o) throw httpError('Not found', 404);
  if (isPurchaseOrderClosed(o.status)) throw httpError(`Order is already ${o.status.toLowerCase()}`, 409);
  const updated = await prisma.$transaction(async (tx) => {
    if (p.data.status === 'CANCELLED' && (o.paidAmount || 0) > 0) {
      // Money already handed over becomes an advance against future orders.
      await tx.supplierPayment.updateMany({ where: { purchaseOrderId: o.id }, data: { purchaseOrderId: null } });
      return tx.purchaseOrder.update({ where: { id: o.id }, data: { status: p.data.status, paidAmount: 0 } });
    }
    return tx.purchaseOrder.update({ where: { id: o.id }, data: { status: p.data.status } });
  });
  res.json(withDue(updated));
}));

// POST /orders/:id/receive — goods arrived. Adds to stock, records the
// latest purchase cost on the product (feeds margin reports). Partial
// receipts are allowed.
const receiveSchema = z.object({
  items: z
    .array(z.object({ itemId: z.number().int().positive(), quantity: qtySchema }))
    .min(1)
    .refine((lines) => new Set(lines.map((l) => l.itemId)).size === lines.length, {
      message: 'Each order line may appear only once per receipt',
    }),
});
router.post('/orders/:id/receive', wrap(async (req, res) => {
  const p = receiveSchema.safeParse(req.body);
  if (!p.success) throw httpError('Invalid input');
  const updated = await prisma.$transaction(async (tx) => {
    const order = await tx.purchaseOrder.findUnique({ where: { id: idParam(req) }, include: { items: true } });
    if (!order) throw httpError('Not found', 404);
    if (isPurchaseOrderClosed(order.status)) throw httpError(`Order is already ${order.status.toLowerCase()}`, 409);
    const byId = new Map(order.items.map((i) => [i.id, i]));
    for (const line of p.data.items) {
      const it = byId.get(line.itemId);
      if (!it) throw httpError('Item is not on this order', 404);
      if (r3(it.receivedQty + line.quantity) > it.quantity + 1e-9) throw httpError(`Cannot receive more than ordered for "${it.name}"`, 409);
      const beforeProduct = await tx.product.findUnique({ where: { id: it.productId }, select: { name: true, stock: true } });
      const updatedProduct = await tx.product.update({ where: { id: it.productId }, data: { stock: { increment: line.quantity }, purchasePrice: it.unitCost } });
      await generateForStockIncrease(tx, { product: updatedProduct, addedQty: line.quantity, createdBy: req.user?.name || null });
      if (beforeProduct) {
        await recordMovement(tx, {
          productId: it.productId, productName: beforeProduct.name, type: 'PURCHASE',
          previousStock: beforeProduct.stock, newStock: beforeProduct.stock + line.quantity,
          reason: 'Purchase order received', referenceType: 'PURCHASE_ORDER', referenceId: order.id,
          referenceLabel: order.number, user: req.user,
        });
      }
      await tx.purchaseOrderItem.update({ where: { id: it.id }, data: { receivedQty: r3(it.receivedQty + line.quantity) } });
    }
    const fresh = await tx.purchaseOrderItem.findMany({ where: { orderId: order.id } });
    const done = fresh.every((i) => i.receivedQty + 1e-9 >= i.quantity);
    const updatedOrder = await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: done ? PURCHASE_ORDER_STATUS.RECEIVED : PURCHASE_ORDER_STATUS.SENT, receivedAt: done ? new Date() : null }, include: { items: true, supplier: true } });
    return withDue(updatedOrder);
  });
  res.json(updated);
}));

module.exports = router;
