const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requirePerm, requireAdmin, isManagerOrAdmin } = require('../middleware/auth');
const { saveEntityImage, serveEntityImage } = require('../lib/entityImages');
const { encryptJson, decryptJson } = require('../lib/secretBox');
const { allocateDueInvoices, buildLedger } = require('../lib/credit');
const { makePortalToken } = require('../lib/publicLink');
const { round2 } = require('../lib/pricing');
const { parsePagination, pageEnvelope, setPageHeaders } = require('../lib/pagination');

const { publicBaseUrl, httpError } = require('../lib/http');
const { audit } = require('../lib/audit');
const router = express.Router();
router.use(requireAuth);

const customerSchema = z.object({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().min(3).max(30),
  address: z.string().trim().max(300).optional().or(z.literal('')),
  email: z.string().trim().max(200).optional().or(z.literal('')),
  gstin: z.string().trim().toUpperCase().regex(/^[0-9A-Z]{15}$/, 'GSTIN must be 15 characters').optional().or(z.literal('')),
  panNumber: z.string().trim().regex(/^[0-9]{9}$/, 'PAN must be exactly 9 digits').optional().or(z.literal('')),
  // Credit controls: null/absent limit = unlimited; 0 = no credit allowed.
  creditLimit: z.number().min(0).max(100_000_000).nullable().optional(),
  creditDueDays: z.number().int().min(0).max(3650).nullable().optional(),
  // Transient photo: data URL to set/replace, null to remove. Stored as a
  // file (imageFile), never as base64 in the DB.
  image: z.string().max(1_200_000).nullable().optional(),
});

// GET /api/customers/image/:name — customer photo (any signed-in staff can
// view; changing one is manager/admin, or at customer creation).
router.get('/image/:name', serveEntityImage);

// GET /api/customers?q=&page=&limit=&sort=newest|name|dueDesc
// Server search + pagination (audit 66 HIGH: the old take=500 silently
// hid customer 501+). With ?page= the reply is the { items, total, page,
// limit, hasMore, totalPages } envelope; without it legacy callers keep
// the bare array (limit default 500, max 1000) + truncation headers.
router.get('/', requirePerm('customers'), async (req, res) => {
  const q = (req.query.q || '').toString().trim().slice(0, 120);
  const where = q ? { OR: [{ name: { contains: q } }, { phone: { contains: q } }, { panNumber: { contains: q } }] } : undefined;
  const sortMap = {
    newest: [{ createdAt: 'desc' }, { id: 'desc' }],
    name: [{ name: 'asc' }, { id: 'asc' }],
    dueDesc: [{ totalDue: 'desc' }, { id: 'asc' }],
  };
  const pg = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
  const take = pg.paginated ? pg.limit : Math.min(Math.max(Number(req.query.limit) || 500, 1), 1000);
  const skip = pg.paginated ? pg.offset : Math.max(Number(req.query.offset) || 0, 0);
  const [customers, total] = await Promise.all([
    prisma.customer.findMany({
      where,
      orderBy: sortMap[String(req.query.sort)] || sortMap.newest,
      take,
      skip,
      include: { face: { select: { id: true } } },
    }),
    prisma.customer.count({ where }),
  ]);
  // faceEnrolled boolean only — descriptor never leaves via list payloads.
  const rows = customers.map(({ cardUid, face, ...c }) => ({ ...c, faceEnrolled: Boolean(face) }));
  setPageHeaders(res, { total, returned: rows.length, offset: skip });
  if (pg.paginated) return res.json(pageEnvelope(rows, total, pg));
  return res.json(rows);
});

// GET /api/customers/top-loyalty?limit=5 — dashboard widget, ranked by
// current loyalty point balance (not lifetime points earned, since redeemed
// points are already subtracted — this reflects what a customer could
// redeem right now).
router.get('/top-loyalty', requirePerm('customers'), async (req, res) => {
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
router.get('/due-summary', requirePerm('customers'), async (req, res) => {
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

// ?q=&sort=oldest|largest&page=&limit= — server search/sort/pagination
// (audit 66 HIGH: take=1000 hid debtor 1001+ and the page summed only
// loaded rows). totalDue/count are SQL aggregates over EVERY debtor,
// never a page sum; bucketTotals cover the full filtered set. Aging /
// oldest-due need FIFO over due invoices, so that scan is lightweight
// (ids + due fields) and only the requested page is serialized in full.
// Legacy shape kept: { customers, totalDue, count, bucketTotals, ... }
// plus items/total/page/hasMore for paginated callers.
router.get('/udharo', requirePerm('customers'), async (req, res) => {
  const now = new Date();
  const q = (req.query.q || '').toString().trim().slice(0, 120);
  const where = {
    totalDue: { gt: 0 },
    ...(q ? { OR: [{ name: { contains: q } }, { phone: { contains: q } }] } : {}),
  };
  const [agg, filteredAgg] = await Promise.all([
    prisma.customer.aggregate({ where: { totalDue: { gt: 0 } }, _sum: { totalDue: true }, _count: true }),
    prisma.customer.aggregate({ where, _sum: { totalDue: true }, _count: true }),
  ]);
  const customers = await prisma.customer.findMany({ where, orderBy: { totalDue: 'desc' } });
  const ids = customers.map((c) => c.id);
  const dueInvoices = [];
  const lastPayments = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const [invs, pays] = await Promise.all([
      prisma.invoice.findMany({
        where: { customerId: { in: chunk }, dueAmount: { gt: 0 } },
        select: { id: true, invoiceNumber: true, customerId: true, dueAmount: true, dueDate: true, createdAt: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      prisma.customerDuePayment.groupBy({
        by: ['customerId'],
        where: { customerId: { in: chunk } },
        _max: { createdAt: true },
      }),
    ]);
    dueInvoices.push(...invs);
    lastPayments.push(...pays);
  }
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
      imageFile: c.imageFile ?? null,
      address: c.address,
      email: c.email,
      totalDue: round2(c.totalDue),
      dueAmount: round2(c.totalDue),
      creditLimit: c.creditLimit ?? null,
      creditAvailable: c.creditLimit == null ? null : round2(Math.max(0, c.creditLimit - c.totalDue)),
      overLimit: c.creditLimit != null && c.totalDue > c.creditLimit + 0.004,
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
  if (String(req.query.sort) === 'largest') {
    rows.sort((a, b) => b.totalDue - a.totalDue || (b.oldestAgeDays ?? -1) - (a.oldestAgeDays ?? -1));
  } else {
    // Oldest due first (unknown-age last), then biggest due.
    rows.sort((a, b) => {
      const at = a.oldestDueDate ? new Date(a.oldestDueDate).getTime() : Infinity;
      const bt = b.oldestDueDate ? new Date(b.oldestDueDate).getTime() : Infinity;
      return at - bt || b.totalDue - a.totalDue;
    });
  }
  const pg = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
  const total = filteredAgg._count;
  const pageRows = pg.paginated ? rows.slice(pg.offset, pg.offset + pg.limit) : rows;
  setPageHeaders(res, { total, returned: pageRows.length, offset: pg.paginated ? pg.offset : 0 });
  res.json({
    customers: pageRows,
    items: pageRows,
    total,
    page: pg.paginated ? pg.page : 1,
    limit: pg.paginated ? pg.limit : total,
    hasMore: pg.paginated ? pg.page * pg.limit < total : false,
    totalPages: pg.paginated ? Math.max(1, Math.ceil(total / pg.limit)) : 1,
    // Aggregates over every debtor (SQL), never the page/filter sum.
    totalDue: round2(agg._sum.totalDue || 0),
    count: agg._count,
    customersWithDue: agg._count,
    filteredTotalDue: round2(filteredAgg._sum.totalDue || 0),
    bucketTotals,
    agingBuckets: Object.entries(bucketTotals).map(([bucket, amount]) => ({ bucket, amount })),
  });
});

// GET /api/customers/dena-baki — money WE owe customers (दिन बाँकी):
// store credit / exchange refund kept as payable. Source bills are
// invoices with refundMode CREDIT; balance is Customer.creditBalance.
// ?q=&page=&limit= — same pagination contract as the udharo book;
// totals are SQL aggregates over everyone owed, never a page sum
// (audit 66 HIGH: take=1000 hid dena customer 1001+).
router.get('/dena-baki', requirePerm('customers'), async (req, res) => {
  const q = (req.query.q || '').toString().trim().slice(0, 120);
  const where = {
    creditBalance: { gt: 0 },
    ...(q ? { OR: [{ name: { contains: q } }, { phone: { contains: q } }] } : {}),
  };
  const pg = parsePagination(req.query, { defaultLimit: 50, maxLimit: 200 });
  const [customers, filteredCount, agg] = await Promise.all([
    prisma.customer.findMany({
      where,
      orderBy: [{ creditBalance: 'desc' }, { id: 'asc' }],
      ...(pg.paginated ? { take: pg.limit, skip: pg.offset } : {}),
    }),
    prisma.customer.count({ where }),
    prisma.customer.aggregate({
      where: { creditBalance: { gt: 0 } },
      _sum: { creditBalance: true, totalDue: true },
      _count: true,
    }),
  ]);
  const ids = customers.map((c) => c.id);
  const sources = [];
  for (let i = 0; i < ids.length; i += 500) {
    sources.push(...await prisma.invoice.findMany({
      where: { customerId: { in: ids.slice(i, i + 500) }, refundMode: 'CREDIT', refundValue: { gt: 0 } },
      select: { id: true, invoiceNumber: true, customerId: true, refundValue: true, createdAt: true, note: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }));
  }
  const byCustomer = new Map();
  for (const src of sources) {
    const list = byCustomer.get(src.customerId) || [];
    list.push(src); byCustomer.set(src.customerId, list);
  }
  const rows = customers.map((c) => ({
    id: c.id, name: c.name, phone: c.phone, imageFile: c.imageFile ?? null, address: c.address,
    denaBaki: round2(c.creditBalance),
    linaBaki: round2(c.totalDue),
    net: round2(c.totalDue - c.creditBalance),
    sources: byCustomer.get(c.id) || [],
    whatsappUrl: `https://wa.me/${c.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Namaste ${c.name}, tapai ko Rs. ${round2(c.creditBalance)} dena baki chha hamro pasal ma. Aayera lina wa arko kinmel ma milaauna saknu huncha. Dhanyabad!`)}`,
  }));
  const totalDenaBaki = round2(agg._sum.creditBalance || 0);
  const totalLinaBaki = round2(agg._sum.totalDue || 0);
  setPageHeaders(res, { total: filteredCount, returned: rows.length, offset: pg.paginated ? pg.offset : 0 });
  res.json({
    customers: rows,
    items: rows,
    total: filteredCount,
    page: pg.paginated ? pg.page : 1,
    limit: pg.paginated ? pg.limit : filteredCount,
    hasMore: pg.paginated ? pg.page * pg.limit < filteredCount : false,
    totalPages: pg.paginated ? Math.max(1, Math.ceil(filteredCount / pg.limit)) : 1,
    totalDenaBaki,
    totalLinaBaki,
    net: round2(totalLinaBaki - totalDenaBaki),
    count: agg._count,
  });
});

// POST /api/customers/:id/dena-baki-pay — pay cash (or tender) out to a
// customer against dena baki. Caps at balance, audit adjustment row,
// cash from drawer records a shift OUT movement (day-end cash out).
router.post('/:id/dena-baki-pay', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const parsed = z.object({
    amount: z.number().positive(),
    method: z.enum(['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR']).default('CASH'),
    note: z.string().trim().max(200).optional().or(z.literal('')),
  }).safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findUnique({ where: { id } });
      if (!existing) throw httpError('Customer not found', 404);
      const amount = round2(Math.min(parsed.data.amount, existing.creditBalance));
      if (amount <= 0) throw httpError('This customer has no dena baki', 400);
      await tx.customerCreditAdjustment.create({
        data: { customerId: id, amount: -amount, reason: `Dena baki paid (${parsed.data.method})${parsed.data.note ? ` — ${parsed.data.note}` : ''}`, createdById: req.user?.id ?? null, createdByName: req.user?.name ?? null },
      });
      const customer = await tx.customer.update({ where: { id }, data: { creditBalance: round2(existing.creditBalance - amount) } });
      if (parsed.data.method === 'CASH' && req.user) {
        const openShift = await tx.shift.findFirst({ where: { userId: req.user.id, closedAt: null }, select: { id: true } });
        if (openShift) await tx.shiftMovement.create({ data: { shiftId: openShift.id, type: 'OUT', amount, note: `Dena baki paid to ${existing.name}` } });
      }
      return { customer, paidAmount: amount, remaining: customer.creditBalance };
    });
    // Over-cap payouts used to cap silently (audit 66 low): say plainly
    // what was actually paid so the cashier hands over the right cash.
    const requestedAmount = round2(parsed.data.amount);
    const capped = result.paidAmount < requestedAmount - 0.004;
    audit(req, 'customer.dena-baki-payout', 'Customer', id, {
      amount: result.paidAmount, requestedAmount, capped, method: parsed.data.method, remaining: result.remaining,
    });
    res.json({
      ...result,
      requestedAmount,
      capped,
      message: capped
        ? `Only Rs. ${result.paidAmount} dena baki was there, so Rs. ${result.paidAmount} was paid (you entered Rs. ${requestedAmount}).`
        : `Rs. ${result.paidAmount} dena baki paid.`,
    });
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Could not pay dena baki' });
  }
});

// GET /api/customers/top-due?limit=5 — dashboard widget, customers who owe
// the most right now.
router.get('/top-due', requirePerm('customers'), async (req, res) => {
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
  const { panNumber, gstin, cardUid, ...tillView } = customer;
  res.json(tillView);
});

// GET /api/customers/by-card/:uid — an NFC card/tag tap identifies the customer.
router.get('/by-card/:uid', async (req, res) => {
  const customer = await prisma.customer.findUnique({ where: { cardUid: String(req.params.uid).toUpperCase() } });
  if (!customer) return res.status(404).json({ error: 'No customer linked to that card' });
  const { panNumber, gstin, cardUid, ...tillView } = customer;
  res.json(tillView);
});

// PUT /api/customers/:id/card — link (or unlink with null) an NFC card UID.
router.put('/:id/card', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  const parsed = z.object({ cardUid: z.string().trim().regex(/^[0-9A-Fa-f:\-]{4,40}$/).nullable() }).safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) return res.status(400).json({ error: 'Invalid input' });
  try {
    const uid = parsed.data.cardUid ? parsed.data.cardUid.toUpperCase().replace(/[:\-]/g, '') : null;
    const updated = await prisma.customer.update({ where: { id }, data: { cardUid: uid } });
    // Linking an NFC card gives whoever holds it a customer lookup key —
    // audited (audit 66 #4), never the card UID itself.
    audit(req, uid ? 'customer.card-link' : 'customer.card-unlink', 'Customer', id, null);
    res.json(updated);
  } catch (e) {
    res.status(e.code === 'P2002' ? 409 : 404).json({ error: e.code === 'P2002' ? 'That card is linked to another customer' : 'Customer not found' });
  }
});

// GET /api/customers/:id/portal-link — the customer's personal loyalty page.
router.get('/:id/portal-link', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid id' });
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  const origin = publicBaseUrl(req);
  const url = `${origin.replace(/\/$/, '')}/me/${makePortalToken(id)}`;
  // Minting a bearer link to a customer's page is audited (never the URL).
  audit(req, 'customer.portal-link-mint', 'Customer', id, null);
  res.json({ url, whatsappUrl: `https://wa.me/${customer.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Your loyalty & receipts page: ${url}`)}` });
});

router.post('/', requirePerm('customers'), async (req, res) => {
  const parsed = customerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const existing = await prisma.customer.findUnique({ where: { phone: parsed.data.phone } });
  if (existing) return res.status(409).json({ error: 'A customer with that phone already exists', customer: existing });

  const { image, ...fields } = parsed.data;
  const data = { ...fields, address: fields.address || null, email: fields.email || null, gstin: fields.gstin || null, panNumber: fields.panNumber || null };
  // Photo optional at creation (incl. POS add-customer by cashier).
  try {
    if (typeof image === 'string' && image) data.imageFile = saveEntityImage(image);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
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
async function settleDue(id, { amount: requested, method, note }, user) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.customer.findUnique({ where: { id } });
    if (!existing) throw httpError('Customer not found', 404);
    const amount = round2(Math.min(requested, existing.totalDue));
    if (amount <= 0) throw httpError('This customer has no outstanding due', 400);
    const payment = await tx.customerDuePayment.create({
      data: { customerId: id, amount, method: method || null, note: note || null, createdById: user?.id ?? null, createdByName: user?.name ?? null },
    });
    // Cash udharo collected into the drawer is a shift IN movement, like
    // dena/expense OUT movements — otherwise day-end expected cash misses
    // it. With no open shift, day-summary counts the payment row itself
    // as unshifted cash (routes/shifts.js), so it is never double-counted.
    if ((method || null) === 'CASH' && user) {
      const openShift = await tx.shift.findFirst({ where: { userId: user.id, closedAt: null }, select: { id: true } });
      if (openShift) await tx.shiftMovement.create({ data: { shiftId: openShift.id, type: 'IN', amount, note: `Udharo collected from ${existing.name}` } });
    }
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
    const { customer } = await settleDue(id, parsed.data, req.user);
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
    const { customer, payment, paidAmount } = await settleDue(id, parsed.data, req.user);
    res.json({ customer, payment, paidAmount, remainingDue: customer.totalDue });
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Could not record payment' });
  }
});

// GET /api/customers/:id/due-payments — settlement history for a customer
router.get('/:id/due-payments', requirePerm('customers'), async (req, res) => {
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
  const { image, ...data } = parsed.data;
  if (image !== undefined) {
    // Cashier can view photos and add one when creating a customer, but
    // changing/removing an existing customer's photo is manager/admin.
    if (!isManagerOrAdmin(req.user)) return res.status(403).json({ error: 'Only manager or admin can change a customer photo' });
    try {
      data.imageFile = image === null ? null : saveEntityImage(image);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  }
  if (data.address === '') data.address = null;
  if (data.email === '') data.email = null;
  if (data.gstin === '') data.gstin = null;
  if (data.panNumber === '') data.panNumber = null;
  if (Object.keys(data).length === 0) return res.status(400).json({ error: 'Nothing to update' });
  try {
    const updated = await prisma.customer.update({ where: { id }, data });
    if (image === null) await prisma.customerFace.deleteMany({ where: { customerId: id } });
    if (image !== undefined) audit(req, 'customer.photo', 'Customer', id, { removed: image === null });
    res.json(updated);
  } catch (e) {
    if (e.code === 'P2002') return res.status(409).json({ error: 'A customer with that phone already exists' });
    if (e.code === 'P2025') return res.status(404).json({ error: 'Customer not found' });
    console.error(e);
    res.status(500).json({ error: 'Could not update customer' });
  }
}
router.patch('/:id', requirePerm('customers'), updateCustomer);
router.put('/:id', requirePerm('customers'), updateCustomer);


// ---- offline face recognition (audit 63, consent-based) ----
// Descriptor computed on-device by the local model; stored encrypted.
// Enroll/delete: manager/admin. Recognize list + confirm: cashier allowed.
// Descriptors are never in customer list/export payloads (separate table).
const descriptorSchema = z.array(z.number().finite()).length(128);

router.post('/:id/face-enroll', requirePerm('customers'), async (req, res) => {
  if (!isManagerOrAdmin(req.user)) return res.status(403).json({ error: 'Only manager or admin can enroll face recognition' });
  const id = Number(req.params.id);
  const parsed = z.object({ descriptor: descriptorSchema, consent: z.literal(true) }).safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    return res.status(400).json({ error: 'Customer consent and a valid face descriptor are required' });
  }
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  const data = {
    descriptorEnc: encryptJson(parsed.data.descriptor),
    consentAt: new Date(),
    createdById: req.user?.id ?? null,
    createdByName: req.user?.name ?? null,
  };
  await prisma.customerFace.upsert({ where: { customerId: id }, create: { customerId: id, ...data }, update: data });
  audit(req, 'customer.face-enroll', 'Customer', id, null);
  res.json({ enrolled: true, consentAt: data.consentAt });
});

router.delete('/:id/face-enroll', requirePerm('customers'), async (req, res) => {
  if (!isManagerOrAdmin(req.user)) return res.status(403).json({ error: 'Only manager or admin can delete face enrollment' });
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  await prisma.customerFace.deleteMany({ where: { customerId: id } });
  audit(req, 'customer.face-delete', 'Customer', id, null);
  res.json({ enrolled: false });
});

// Enrolled faces for on-device matching at POS. Cashier allowed; returns
// only what the candidate card needs. Audited as a bulk biometric read.
router.get('/face-descriptors', requirePerm('customers'), async (req, res) => {
  const faces = await prisma.customerFace.findMany({ include: { customer: true }, take: 2000 });
  audit(req, 'customer.face-list', 'Customer', null, { count: faces.length });
  res.json({
    customers: faces.map((f) => ({
      id: f.customer.id,
      name: f.customer.name,
      phone: f.customer.phone,
      imageFile: f.customer.imageFile ?? null,
      totalDue: round2(f.customer.totalDue),
      creditBalance: round2(f.customer.creditBalance),
      descriptor: decryptJson(f.descriptorEnc),
    })).filter((c) => Array.isArray(c.descriptor)),
  });
});

// Cashier confirmed a recognition candidate at POS (never auto-attached).
router.post('/:id/face-recognize-confirm', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  audit(req, 'customer.face-recognize-confirm', 'Customer', id, null);
  const { panNumber, gstin, cardUid, ...tillView } = customer;
  res.json(tillView);
});

// GET /api/customers/:id/history?limit=&offset= — bills (with items), due
// payments and returns for one customer, newest first, each list paginated
// by the same limit/offset, plus lifetime totals.
router.get('/:id/history', requirePerm('customers'), async (req, res) => {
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


// ---- Credit (udharo) ledger / overdue / reporting (CREDIT-003..005) ------
// NOTE: literal routes (/overdue, /credit-report) are registered before
// /:id/history-style params would ever match them; Express matches in
// registration order and these have no param segment, so they are safe here
// only because no GET /:id route exists in this router.


// Due invoices for many customers, chunked under SQLite's variable cap.
// No row cap: overdue/credit totals must cover debtor 1001+ too (audit 66).
async function dueInvoicesFor(ids) {
  const invoices = [];
  for (let i = 0; i < ids.length; i += 500) {
    invoices.push(...await prisma.invoice.findMany({
      where: { customerId: { in: ids.slice(i, i + 500) }, dueAmount: { gt: 0 }, status: { not: 'CANCELLED' } },
      select: { id: true, invoiceNumber: true, customerId: true, dueAmount: true, dueDate: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }));
  }
  return invoices;
}

// GET /api/customers/overdue — every unpaid due invoice past its due date
// (FIFO-allocated), most overdue first, plus per-customer rollup.
router.get('/overdue', requirePerm('customers'), async (req, res) => {
  const now = new Date();
  const customers = await prisma.customer.findMany({ where: { totalDue: { gt: 0 } } });
  const ids = customers.map((c) => c.id);
  const invoices = await dueInvoicesFor(ids);
  const byCustomer = new Map();
  for (const inv of invoices) {
    const list = byCustomer.get(inv.customerId) || [];
    list.push(inv); byCustomer.set(inv.customerId, list);
  }
  const rows = [];
  for (const c of customers) {
    for (const row of allocateDueInvoices(byCustomer.get(c.id) || [], c.totalDue, now)) {
      if (row.overdue) rows.push({ ...row, customerName: c.name, customerPhone: c.phone, totalDue: round2(c.totalDue), creditLimit: c.creditLimit ?? null });
    }
  }
  rows.sort((a, b) => b.overdueDays - a.overdueDays || b.remaining - a.remaining);
  res.json({
    overdue: rows,
    count: rows.length,
    customersOverdue: new Set(rows.map((r) => r.customerId)).size,
    totalOverdue: round2(rows.reduce((sum, r) => sum + r.remaining, 0)),
  });
});

// GET /api/customers/credit-report?from=&to= — outstanding, overdue, limits
// and repayment history totals for the period (defaults: all time).
router.get('/credit-report', requirePerm('reports'), async (req, res) => {
  const now = new Date();
  const range = {};
  if (req.query.from) range.gte = new Date(String(req.query.from));
  if (req.query.to) range.lte = new Date(String(req.query.to));
  const dateWhere = Object.keys(range).length ? { createdAt: range } : {};
  const [customers, dueAgg, repayAgg, adjAgg, creditSales] = await Promise.all([
    prisma.customer.findMany({ where: { totalDue: { gt: 0 } }, orderBy: { totalDue: 'desc' } }),
    prisma.customer.aggregate({ where: { totalDue: { gt: 0 } }, _sum: { totalDue: true }, _count: true }),
    prisma.customerDuePayment.aggregate({ where: dateWhere, _sum: { amount: true }, _count: true }),
    prisma.customerCreditAdjustment.aggregate({ where: dateWhere, _sum: { amount: true }, _count: true }),
    prisma.invoice.aggregate({
      where: { dueAmount: { gt: 0 }, status: { not: 'CANCELLED' }, ...dateWhere },
      _sum: { dueAmount: true }, _count: true,
    }),
  ]);
  const ids = customers.map((c) => c.id);
  const invoices = await dueInvoicesFor(ids);
  const byCustomer = new Map();
  for (const inv of invoices) {
    const list = byCustomer.get(inv.customerId) || [];
    list.push(inv); byCustomer.set(inv.customerId, list);
  }
  let totalOverdue = 0;
  const rows = customers.map((c) => {
    const allocated = allocateDueInvoices(byCustomer.get(c.id) || [], c.totalDue, now);
    const overdueAmount = round2(allocated.filter((r) => r.overdue).reduce((s, r) => s + r.remaining, 0));
    totalOverdue = round2(totalOverdue + overdueAmount);
    const nextDue = allocated.length ? allocated.reduce((min, r) => (r.dueDate < min ? r.dueDate : min), allocated[0].dueDate) : null;
    return {
      id: c.id, name: c.name, phone: c.phone, totalDue: round2(c.totalDue),
      creditLimit: c.creditLimit ?? null,
      creditAvailable: c.creditLimit == null ? null : round2(Math.max(0, c.creditLimit - c.totalDue)),
      overLimit: c.creditLimit != null && c.totalDue > c.creditLimit + 0.004,
      overdueAmount, nextDueDate: nextDue,
      oldestOverdueDays: allocated.reduce((m, r) => Math.max(m, r.overdueDays), 0),
    };
  });
  res.json({
    outstanding: round2(dueAgg._sum.totalDue || 0),
    customersWithDue: dueAgg._count,
    totalOverdue,
    overLimitCount: rows.filter((r) => r.overLimit).length,
    period: {
      creditGiven: round2(creditSales._sum.dueAmount || 0), creditBills: creditSales._count,
      repaid: round2(repayAgg._sum.amount || 0), repayments: repayAgg._count,
      adjustments: round2(adjAgg._sum.amount || 0), adjustmentCount: adjAgg._count,
    },
    customers: rows,
  });
});

// GET /api/customers/:id/ledger?limit=&offset= — chronological ledger with
// running due balance (credit purchases, repayments, refunds, adjustments).
// Newest last within the page; pagination walks from the oldest event so
// running balances are always true. `reconciles` flags legacy drift between
// the computed balance and Customer.totalDue instead of hiding it.
router.get('/:id/ledger', requirePerm('customers'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const customer = await prisma.customer.findUnique({ where: { id } });
  if (!customer) return res.status(404).json({ error: 'Customer not found' });
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const [invoices, duePayments, returns, adjustments] = await Promise.all([
    prisma.invoice.findMany({
      where: { customerId: id },
      select: { id: true, invoiceNumber: true, totalAmount: true, dueAmount: true, dueDate: true, previousDuePaid: true, status: true, cancelledAt: true, createdAt: true, refundMode: true, refundValue: true, creditApplied: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 5000,
    }),
    prisma.customerDuePayment.findMany({ where: { customerId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 5000 }),
    prisma.return.findMany({
      where: { customerId: id },
      include: { invoice: { select: { id: true, invoiceNumber: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 5000,
    }),
    prisma.customerCreditAdjustment.findMany({ where: { customerId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 5000 }),
  ]);
  const { events, computedBalance } = buildLedger({ invoices, duePayments, returns, adjustments });
  res.json({
    customer: { id: customer.id, name: customer.name, phone: customer.phone, totalDue: round2(customer.totalDue), creditLimit: customer.creditLimit ?? null, creditDueDays: customer.creditDueDays ?? null, creditBalance: customer.creditBalance },
    events: events.slice(offset, offset + limit),
    totalEvents: events.length,
    computedBalance,
    reconciles: Math.abs(computedBalance - round2(customer.totalDue)) <= 0.01,
    pagination: { limit, offset },
  });
});

// POST /api/customers/:id/credit-adjustment { amount, reason } — admin-only
// manual due adjustment (write-off/correction); amount is the signed delta
// to totalDue and the balance never goes below zero.
router.post('/:id/credit-adjustment', requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer id' });
  const parsed = z.object({
    amount: z.number().refine((n) => n !== 0, 'Amount cannot be zero'),
    reason: z.string().trim().min(3).max(300),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'An amount and a reason (3+ characters) are required' });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id } });
      if (!customer) throw httpError('Customer not found', 404);
      const newDue = round2(customer.totalDue + parsed.data.amount);
      if (newDue < 0) throw httpError(`Adjustment would take the due below zero (owes Rs. ${round2(customer.totalDue)})`, 400);
      const adjustment = await tx.customerCreditAdjustment.create({
        data: { customerId: id, amount: round2(parsed.data.amount), reason: parsed.data.reason, createdById: req.user.id, createdByName: req.user.name },
      });
      const updated = await tx.customer.update({ where: { id }, data: { totalDue: newDue } });
      return { customer: updated, adjustment };
    });
    audit(req, 'customer.credit-adjustment', 'Customer', id, {
      amount: round2(parsed.data.amount), reason: parsed.data.reason, newDue: result.customer.totalDue,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Adjustment failed' });
  }
});

module.exports = router;
