const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requirePerm } = require('../middleware/auth');
const { makePortalToken } = require('../lib/publicLink');
const { round2 } = require('../lib/pricing');

const { publicBaseUrl, httpError } = require('../lib/http');
const router = express.Router();
router.use(requireAuth);

const customerSchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().min(3).max(30),
  address: z.string().trim().max(300).optional().or(z.literal('')),
  email: z.string().trim().max(200).optional().or(z.literal('')),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/, 'GSTIN must be 15 characters').optional().or(z.literal('')),
  panNumber: z.string().trim().regex(/^[0-9]{9}$/, 'PAN must be exactly 9 digits').optional().or(z.literal('')),
});

// GET /api/customers?q=search
router.get('/', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  const customers = await prisma.customer.findMany({
    where: q ? { OR: [{ name: { contains: q } }, { phone: { contains: q } }, { panNumber: { contains: q } }] } : undefined,
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  res.json(customers);
});

// GET /api/customers/top-loyalty?limit=5 — dashboard widget, ranked by
// current loyalty point balance (not lifetime points earned, since redeemed
// points are already subtracted — this reflects what a customer could
// redeem right now).
router.get('/top-loyalty', async (req, res) => {
  const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
  const customers = await prisma.customer.findMany({
    where: { loyaltyPoints: { gt: 0 } },
    orderBy: { loyaltyPoints: 'desc' },
    take: limit,
  });
  res.json(customers);
});

// GET /api/customers/due-summary — dashboard "Total Due" stat: how much
// udhaar is outstanding across every customer right now, and how many
// customers it's spread across. Summed in SQL rather than pulled client-side
// so this stays correct even past the 500-row cap on GET /customers.
router.get('/due-summary', async (req, res) => {
  const [agg, count] = await Promise.all([
    prisma.customer.aggregate({ where: { totalDue: { gt: 0 } }, _sum: { totalDue: true } }),
    prisma.customer.count({ where: { totalDue: { gt: 0 } } }),
  ]);
  res.json({ totalDue: round2(agg._sum.totalDue || 0), customersWithDue: count });
});

// GET /api/customers/udharo — the udharo book: everyone who owes money,
// oldest due first, with aging buckets. Oldest-due/aging are derived FIFO:
// settlements (due payments, bill-time due collection, due adjustments) are
// treated as paying the OLDEST due invoices first, so whatever remains of
// totalDue sits on the newest unpaid due invoices. Any due that cannot be
// traced to an invoice (legacy/manual) lands in the "unknown" bucket.
const AGING_BUCKETS = [
  { bucket: '0-7', maxDays: 7 },
  { bucket: '8-30', maxDays: 30 },
  { bucket: '31-60', maxDays: 60 },
  { bucket: '61-90', maxDays: 90 },
  { bucket: '90+', maxDays: Infinity },
];
const bucketForAge = (ageDays) => AGING_BUCKETS.find((b) => ageDays <= b.maxDays).bucket;

router.get('/udharo', async (req, res) => {
  const now = new Date();
  const customers = await prisma.customer.findMany({
    where: { totalDue: { gt: 0 } },
    orderBy: { totalDue: 'desc' },
    take: 1000,
  });
  const ids = customers.map((c) => c.id);
  const [dueInvoices, lastPayments] = ids.length
    ? await Promise.all([
        prisma.invoice.findMany({
          where: { customerId: { in: ids }, dueAmount: { gt: 0 } },
          select: { id: true, invoiceNumber: true, customerId: true, dueAmount: true, createdAt: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
        prisma.customerDuePayment.groupBy({
          by: ['customerId'],
          where: { customerId: { in: ids } },
          _max: { createdAt: true },
        }),
      ])
    : [[], []];
  const invoicesByCustomer = new Map();
  for (const inv of dueInvoices) {
    const list = invoicesByCustomer.get(inv.customerId) || [];
    list.push(inv);
    invoicesByCustomer.set(inv.customerId, list);
  }
  const lastPaymentBy = new Map(lastPayments.map((r) => [r.customerId, r._max.createdAt]));
  const bucketTotals = Object.fromEntries([...AGING_BUCKETS.map((b) => b.bucket), 'unknown'].map((k) => [k, 0]));

  const rows = customers.map((c) => {
    const invoices = invoicesByCustomer.get(c.id) || [];
    const incurred = round2(invoices.reduce((sum, i) => sum + i.dueAmount, 0));
    // Settled = everything incurred that is no longer owed (FIFO from oldest).
    let settledLeft = Math.max(0, round2(incurred - c.totalDue));
    const aging = Object.fromEntries(Object.keys(bucketTotals).map((k) => [k, 0]));
    let oldestDueDate = null;
    let oldestDueInvoice = null;
    for (const inv of invoices) {
      const consumed = Math.min(settledLeft, inv.dueAmount);
      settledLeft = round2(settledLeft - consumed);
      const remaining = round2(inv.dueAmount - consumed);
      if (remaining <= 0.004) continue;
      if (!oldestDueDate) {
        oldestDueDate = inv.createdAt;
        oldestDueInvoice = inv.invoiceNumber;
      }
      const ageDays = Math.floor((now - new Date(inv.createdAt)) / 86400000);
      aging[bucketForAge(ageDays)] = round2(aging[bucketForAge(ageDays)] + remaining);
    }
    const traced = round2(Object.values(aging).reduce((sum, v) => sum + v, 0));
    if (c.totalDue - traced > 0.004) aging.unknown = round2(c.totalDue - traced);
    for (const [k, v] of Object.entries(aging)) bucketTotals[k] = round2(bucketTotals[k] + v);
    const oldestAgeDays = oldestDueDate ? Math.floor((now - new Date(oldestDueDate)) / 86400000) : null;
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      address: c.address,
      email: c.email,
      totalDue: round2(c.totalDue),
      dueAmount: round2(c.totalDue),
      creditBalance: c.creditBalance,
      oldestDueDate,
      oldestDueInvoice,
      oldestAgeDays,
      agingBucket: oldestAgeDays == null ? 'unknown' : bucketForAge(oldestAgeDays),
      aging,
      lastPaymentDate: lastPaymentBy.get(c.id) || null,
      whatsappUrl: `https://wa.me/${c.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Namaste ${c.name}, tapai ko udharo Rs. ${round2(c.totalDue)} baki chha. Dhanyabad!`)}`,
    };
  });
  // Oldest due first (unknown-age last), then biggest due.
  rows.sort((a, b) => {
    const at = a.oldestDueDate ? new Date(a.oldestDueDate).getTime() : Infinity;
    const bt = b.oldestDueDate ? new Date(b.oldestDueDate).getTime() : Infinity;
    return at - bt || b.totalDue - a.totalDue;
  });
  res.json({
    customers: rows,
    totalDue: round2(rows.reduce((sum, r) => sum + r.totalDue, 0)),
    count: rows.length,
    bucketTotals,
    agingBuckets: Object.entries(bucketTotals).map(([bucket, amount]) => ({ bucket, amount })),
  });
});

// GET /api/customers/top-due?limit=5 — dashboard widget, customers who owe
// the most right now.
router.get('/top-due', async (req, res) => {
  const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
  const customers = await prisma.customer.findMany({
    where: { totalDue: { gt: 0 } },
    orderBy: { totalDue: 'desc' },
    take: limit,
  });
  res.json(customers);
});

// GET /api/customers/phone/:phone — POS lookup for loyalty
router.get('/phone/:phone', async (req, res) => {
  const customer = await prisma.customer.findUnique({ where: { phone: req.params.phone } });
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  res.json(customer);
});

// GET /api/customers/by-card/:uid — an NFC card/tag tap identifies the customer.
router.get('/by-card/:uid', async (req, res) => {
  const customer = await prisma.customer.findUnique({ where: { cardUid: String(req.params.uid).toUpperCase() } });
  if (!customer) return res.status(404).json({ error: 'No customer linked to that card' });
  res.json(customer);
});

// PUT /api/customers/:id/card — link (or unlink with null) an NFC card UID.
router.put('/:id/card', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ cardUid: z.string().trim().regex(/^[0-9A-Fa-f:\-]{4,40}$/).nullable() }).safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) return res.status(400).json({ error: 'Invalid input' });
  try {
    const uid = parsed.data.cardUid ? parsed.data.cardUid.toUpperCase().replace(/[:\-]/g, '') : null;
    res.json(await prisma.customer.update({ where: { id }, data: { cardUid: uid } }));
  } catch (e) {
    res.status(e.code === 'P2002' ? 409 : 404).json({ error: e.code === 'P2002' ? 'That card is linked to another customer' : 'Customer not found' });
  }
});

// GET /api/customers/:id/portal-link — the customer's personal loyalty page.
router.get('/:id/portal-link', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  const origin = publicBaseUrl(req);
  const url = `${origin.replace(/\/$/, '')}/me/${makePortalToken(id)}`;
  res.json({ url, whatsappUrl: `https://wa.me/${customer.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Your loyalty & receipts page: ${url}`)}` });
});

router.post('/', requirePerm('customers'), async (req, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const existing = await prisma.customer.findUnique({ where: { phone: parsed.data.phone } });
  if (existing) return res.status(409).json({ error: 'A customer with that phone already exists', customer: existing });

  const data = { ...parsed.data, address: parsed.data.address || null, email: parsed.data.email || null, gstin: parsed.data.gstin || null, panNumber: parsed.data.panNumber || null };
  const customer = await prisma.customer.create({ data });
  res.status(201).json(customer);
});

const settleDueSchema = z.object({
  amount: z.number().positive(),
  method: z.enum(['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR']).optional(),
  note: z.string().trim().max(200).optional().or(z.literal('')),
});

// Shared settle logic for /settle-due and /udharo-payment: caps at the
// balance, writes the CustomerDuePayment audit row, lands exactly on 0.
async function settleDue(id, { amount: requested, method, note }) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.customer.findUnique({ where: { id } });
    if (!existing) throw httpError('Customer not found', 404);
    const amount = round2(Math.min(requested, existing.totalDue));
    if (amount <= 0) throw httpError('This customer has no outstanding due', 400);
    const payment = await tx.customerDuePayment.create({
      data: { customerId: id, amount, method: method || null, note: note || null },
    });
    const customer = await tx.customer.update({
      where: { id },
      data: { totalDue: round2(existing.totalDue - amount) },
    });
    return { customer, payment, paidAmount: amount };
  });
}

// POST /api/customers/:id/settle-due — record a payment against a
// customer's running due balance ("udhaar"). Kept as its own audit trail
// (CustomerDuePayment) rather than just decrementing a number with no
// history. Amount is capped at the current balance — can't "overpay" a due
// into a negative number by mistake.
router.post('/:id/settle-due', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const parsed = settleDueSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  try {
    const { customer } = await settleDue(id, parsed.data);
    res.json(customer);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Could not record payment' });
  }
});

// POST /api/customers/:id/udharo-payment — same settle logic, richer reply
// for the udharo book UI (what was actually applied + what remains).
router.post('/:id/udharo-payment', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const parsed = settleDueSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  try {
    const { customer, payment, paidAmount } = await settleDue(id, parsed.data);
    res.json({ customer, payment, paidAmount, remainingDue: customer.totalDue });
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Could not record payment' });
  }
});

// GET /api/customers/:id/due-payments — settlement history for a customer
router.get('/:id/due-payments', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const payments = await prisma.customerDuePayment.findMany({
    where: { customerId: id },
    orderBy: { createdAt: 'desc' },
  });
  res.json(payments);
});

// PATCH (and legacy PUT) /api/customers/:id — edit name/phone/address/email.
// Phone stays unique: a clash is a 409 naming the problem, not a bare 404.
async function updateCustomer(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const parsed = customerSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const data = { ...parsed.data };
  if (data.address === '') data.address = null;
  if (data.email === '') data.email = null;
  if (data.gstin === '') data.gstin = null;
  if (data.panNumber === '') data.panNumber = null;
  if (Object.keys(data).length === 0) return res.status(400).json({ error: 'Nothing to update' });
  try {
    res.json(await prisma.customer.update({ where: { id }, data }));
  } catch (e) {
    if (e.code === 'P2002') return res.status(409).json({ error: 'A customer with that phone already exists' });
    if (e.code === 'P2025') return res.status(404).json({ error: 'Customer not found' });
    console.error(e);
    res.status(500).json({ error: 'Could not update customer' });
  }
}
router.patch('/:id', requirePerm('customers'), updateCustomer);
router.put('/:id', requirePerm('customers'), updateCustomer);

// GET /api/customers/:id/history?limit=&offset= — bills (with items), due
// payments and returns for one customer, newest first, each list paginated
// by the same limit/offset, plus lifetime totals.
router.get('/:id/history', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const [invoices, invoiceCount, duePayments, dueAgg, returns, returnAgg] = await Promise.all([
    prisma.invoice.findMany({
      where: { customerId: id },
      include: { items: true, payments: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit, skip: offset,
    }),
    prisma.invoice.count({ where: { customerId: id } }),
    prisma.customerDuePayment.findMany({
      where: { customerId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit, skip: offset,
    }),
    prisma.customerDuePayment.aggregate({ where: { customerId: id }, _sum: { amount: true }, _count: true }),
    prisma.return.findMany({
      where: { customerId: id },
      include: { items: true, invoice: { select: { id: true, invoiceNumber: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit, skip: offset,
    }),
    prisma.return.aggregate({ where: { customerId: id }, _sum: { totalRefund: true }, _count: true }),
  ]);
  res.json({
    customer,
    invoices,
    duePayments,
    returns,
    totals: {
      invoiceCount,
      totalSpent: customer.totalSpent,
      totalDue: customer.totalDue,
      creditBalance: customer.creditBalance,
      visits: customer.visits,
      duePaymentCount: dueAgg._count,
      duePaidTotal: round2(dueAgg._sum.amount || 0),
      returnCount: returnAgg._count,
      totalRefunded: round2(returnAgg._sum.totalRefund || 0),
    },
    pagination: { limit, offset },
  });
});

module.exports = router;
