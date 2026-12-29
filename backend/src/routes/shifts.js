const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requirePerm, hasPerm } = require('../middleware/auth');
const { round2 } = require('../lib/pricing');
const { dayRange, dayKey } = require('../lib/dayRange');
const reports = require('../lib/reports');

const TENDER_KEYS = ['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR'];
// Payment breakdown with every Nepal tender present (0 when unused), so the
// day-end UI never has to guess at missing keys. Legacy methods (UPI) ride
// along as extra keys when present in the data.
function paymentBreakdown(byMethod) {
  const out = Object.fromEntries(TENDER_KEYS.map((k) => [k, round2(byMethod[k] || 0)]));
  // UDHARO is credit given, not money collected — never a breakdown bucket
  // (the due shows as newDue; paid-now money rides its real tender).
  for (const [k, v] of Object.entries(byMethod)) if (!(k in out) && k !== 'UDHARO') out[k] = round2(v);
  return out;
}
// Friendly aliases alongside the stored column names (openingCash etc.).
function presentShift(shift, totals) {
  return {
    ...shift,
    openingCash: shift.openingFloat,
    countedCash: shift.closingCounted ?? null,
    difference: shift.variance ?? null,
    ...(totals || {}),
  };
}

const router = express.Router();
router.use(requireAuth);

// Cash that should physically be in the drawer for a shift: opening float,
// plus cash taken on cash bills (net of what was applied from the old due),
// minus cash paid out as refunds, plus/minus manual pay-in / pay-out.
async function shiftTotals(shift) {
  const invoices = await prisma.invoice.findMany({
    where: { shiftId: shift.id, status: { not: 'CANCELLED' } },
    select: {
      id: true, paymentMethod: true, amountPaid: true, previousDuePaid: true,
      refundValue: true, refundMode: true, totalAmount: true,
      payments: { select: { method: true, amount: true } },
    },
  });
  let cashSales = 0;
  let cashRefunds = 0;
  const byMethod = {};
  for (const i of invoices) {
    if (i.payments.length > 0) {
      // Per-tender rows cover split bills: cash portion counts toward drawer.
      // Udharo paid-now money is a row under its real tender; the due
      // portion has no row and is never counted here.
      for (const pay of i.payments) {
        if (pay.method === 'UDHARO') continue;
        byMethod[pay.method] = round2((byMethod[pay.method] || 0) + pay.amount);
        if (pay.method === 'CASH') cashSales += pay.amount;
      }
    } else if (i.paymentMethod !== 'UDHARO') {
      // Legacy invoices without payment rows. (Full-udharo bills have no
      // rows by design — nothing was collected, so nothing is added; the
      // legacy totalAmount fallback would invent collected money.)
      byMethod[i.paymentMethod] = round2((byMethod[i.paymentMethod] || 0) + i.totalAmount);
      if (i.paymentMethod === 'CASH') cashSales += i.amountPaid + i.previousDuePaid;
    }
    if (i.refundMode === 'CASH') cashRefunds += i.refundValue;
  }
  // Standalone cash refunds paid out during this shift (exchange refunds are
  // already counted via invoice refundValue above; those Return rows carry
  // no shiftId, standalone ones do).
  const standaloneRefunds = await prisma.return.aggregate({
    where: { shiftId: shift.id, refundMethod: 'CASH' },
    _sum: { totalRefund: true },
  });
  cashRefunds += standaloneRefunds._sum.totalRefund || 0;
  const movements = await prisma.shiftMovement.findMany({ where: { shiftId: shift.id }, orderBy: { id: 'asc' } });
  const cashIn = movements.filter((m) => m.type === 'IN').reduce((s, m) => s + m.amount, 0);
  const cashOut = movements.filter((m) => m.type === 'OUT').reduce((s, m) => s + m.amount, 0);
  const expectedCash = round2(shift.openingFloat + cashSales - cashRefunds + cashIn - cashOut);
  // Kharcha entered during this shift (linked at entry time; unlinked
  // same-user entries inside the shift window count too). Informational
  // here: an expense only moves expectedCash when it was paid from the
  // drawer, which already recorded an OUT movement (routes/expenses.js) —
  // deducting the expense total again would double-count it.
  const windowEnd = shift.closedAt || new Date();
  const expenses = await prisma.expense.findMany({
    where: {
      OR: [
        { shiftId: shift.id },
        { shiftId: null, createdById: shift.userId, date: { gte: shift.openedAt, lte: windowEnd } },
      ],
    },
    orderBy: { id: 'asc' },
  });
  const breakdown = paymentBreakdown(byMethod);
  return {
    bills: invoices.length,
    salesByMethod: byMethod,
    paymentBreakdown: breakdown,
    totalSales: round2(Object.values(byMethod).reduce((sum, v) => sum + v, 0)),
    cashSales: round2(cashSales),
    // Cash portion of split bills is already inside cashSales/paymentBreakdown.CASH
    // via InvoicePayment rows; splitCash names that portion explicitly.
    splitCash: round2(invoices
      .filter((i) => i.paymentMethod === 'SPLIT')
      .flatMap((i) => i.payments)
      .filter((pay) => pay.method === 'CASH')
      .reduce((sum, pay) => sum + pay.amount, 0)),
    cashRefunds: round2(cashRefunds),
    cashIn: round2(cashIn),
    cashOut: round2(cashOut),
    expectedCash,
    expenses,
    expenseTotal: round2(expenses.reduce((sum, e) => sum + e.amount, 0)),
    movements,
  };
}

// GET /api/shifts/current — this user's open shift with live drawer totals.
router.get('/current', async (req, res) => {
  const shift = await prisma.shift.findFirst({ where: { userId: req.user.id, closedAt: null } });
  if (!shift) return res.json(null);
  res.json(presentShift(shift, await shiftTotals(shift)));
});

// GET /api/shifts/day-summary?date=YYYY-MM-DD — the day-end screen in one
// call: every bill that local day (shift or not), tender breakdown, cash
// in/out, refunds, kharcha, udharo collected/new, the day's shifts with
// counted-vs-expected, and profit with expenses deducted.
router.get('/day-summary', requirePerm('reports'), async (req, res) => {
  if (typeof req.query.date === 'string' && Number.isNaN(new Date(`${req.query.date}T00:00:00`).getTime())) {
    return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
  }
  const { start, end, date } = dayRange(typeof req.query.date === 'string' ? req.query.date : new Date());
  const [invoices, returns, expenseRows, duePayments, shifts, totals] = await Promise.all([
    prisma.invoice.findMany({
      where: { createdAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } },
      select: {
        id: true, paymentMethod: true, amountPaid: true, previousDuePaid: true,
        refundValue: true, refundMode: true, totalAmount: true, dueAmount: true,
        payments: { select: { method: true, amount: true } },
      },
    }),
    prisma.return.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: { totalRefund: true, refundMethod: true, shiftId: true },
    }),
    prisma.expense.findMany({ where: { date: { gte: start, lt: end } }, orderBy: { id: 'asc' } }),
    prisma.customerDuePayment.aggregate({ where: { createdAt: { gte: start, lt: end } }, _sum: { amount: true }, _count: true }),
    prisma.shift.findMany({
      where: { openedAt: { gte: start, lt: end } },
      orderBy: { openedAt: 'asc' },
    }),
    reports.totalsFor(start, end),
  ]);
  const byMethod = {};
  let cashSales = 0;
  let splitCash = 0;
  let cashRefunds = 0;
  let newDue = 0;
  for (const i of invoices) {
    newDue = round2(newDue + i.dueAmount);
    if (i.payments.length > 0) {
      for (const pay of i.payments) {
        if (pay.method === 'UDHARO') continue; // credit given, not collected
        byMethod[pay.method] = round2((byMethod[pay.method] || 0) + pay.amount);
        if (pay.method === 'CASH') {
          cashSales += pay.amount;
          if (i.paymentMethod === 'SPLIT') splitCash += pay.amount;
        }
      }
    } else if (i.paymentMethod !== 'UDHARO') {
      // Legacy fallback; full-udharo bills (no payment rows) collected
      // nothing and must not add their totalAmount as collected money.
      byMethod[i.paymentMethod] = round2((byMethod[i.paymentMethod] || 0) + i.totalAmount);
      if (i.paymentMethod === 'CASH') cashSales += i.amountPaid + i.previousDuePaid;
    }
    if (i.refundMode === 'CASH') cashRefunds += i.refundValue;
  }
  // Standalone cash refunds (exchange refunds already counted above).
  cashRefunds += returns.filter((r) => r.shiftId != null && r.refundMethod === 'CASH').reduce((s, r) => s + r.totalRefund, 0);
  const refundsByMethod = {};
  for (const r of returns) refundsByMethod[r.refundMethod] = round2((refundsByMethod[r.refundMethod] || 0) + r.totalRefund);
  const expenseByCategory = {};
  for (const e of expenseRows) expenseByCategory[e.category] = round2((expenseByCategory[e.category] || 0) + e.amount);
  const closedShifts = shifts.filter((sh) => sh.closedAt);
  const expectedCash = closedShifts.length ? round2(closedShifts.reduce((s, sh) => s + (sh.expectedCash || 0), 0)) : null;
  const countedCash = closedShifts.length ? round2(closedShifts.reduce((s, sh) => s + (sh.closingCounted || 0), 0)) : null;
  res.json({
    date,
    bills: invoices.length,
    totalSales: round2(Object.values(byMethod).reduce((s, v) => s + v, 0)),
    salesByMethod: byMethod,
    paymentBreakdown: paymentBreakdown(byMethod),
    cashSales: round2(cashSales),
    splitCash: round2(splitCash),
    cashRefunds: round2(cashRefunds),
    refundsTotal: round2(returns.reduce((s, r) => s + r.totalRefund, 0)),
    refundsByMethod,
    expenses: expenseRows,
    expenseTotal: round2(expenseRows.reduce((s, e) => s + e.amount, 0)),
    expenseByCategory,
    dueCollected: round2(duePayments._sum.amount || 0),
    dueCollectedCount: duePayments._count,
    newDue,
    shifts: shifts.map((sh) => presentShift(sh)),
    openingCash: round2(shifts.reduce((s, sh) => s + sh.openingFloat, 0)),
    expectedCash,
    countedCash,
    difference: expectedCash != null && countedCash != null ? round2(countedCash - expectedCash) : null,
    totals, // revenue/cost/grossProfit/expenses/netProfit for the day
  });
});

router.post('/open', async (req, res) => {
  // openingCash is the day-end UI's name for the same opening float.
  const parsed = z
    .object({
      openingFloat: z.number().min(0).max(10_000_000).optional(),
      openingCash: z.number().min(0).max(10_000_000).optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid opening float' });
  const open = await prisma.shift.findFirst({ where: { userId: req.user.id, closedAt: null } });
  if (open) return res.status(409).json({ error: 'You already have an open shift — close it first' });
  const shift = await prisma.shift.create({
    data: { userId: req.user.id, userName: req.user.name, openingFloat: parsed.data.openingCash ?? parsed.data.openingFloat ?? 0 },
  });
  res.status(201).json(presentShift(shift, await shiftTotals(shift)));
});

router.post('/movement', async (req, res) => {
  const parsed = z
    .object({ type: z.enum(['IN', 'OUT']), amount: z.number().positive().max(10_000_000), note: z.string().trim().max(200).optional() })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input' });
  const shift = await prisma.shift.findFirst({ where: { userId: req.user.id, closedAt: null } });
  if (!shift) return res.status(409).json({ error: 'Open a shift first' });
  const m = await prisma.shiftMovement.create({ data: { shiftId: shift.id, ...parsed.data } });
  res.status(201).json(m);
});

// POST /api/shifts/close — count the drawer; variance = counted − expected.
router.post('/close', async (req, res) => {
  const parsed = z
    .object({
      closingCounted: z.number().min(0).max(100_000_000).optional(),
      countedCash: z.number().min(0).max(100_000_000).optional(),
      note: z.string().trim().max(300).optional(),
    })
    .refine((d) => d.closingCounted != null || d.countedCash != null)
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter the counted cash' });
  const counted = parsed.data.countedCash ?? parsed.data.closingCounted;
  const shift = await prisma.shift.findFirst({ where: { userId: req.user.id, closedAt: null } });
  if (!shift) return res.status(409).json({ error: 'No open shift' });
  const totals = await shiftTotals(shift);
  const closed = await prisma.shift.update({
    where: { id: shift.id },
    data: {
      closedAt: new Date(),
      closingCounted: counted,
      expectedCash: totals.expectedCash,
      variance: round2(counted - totals.expectedCash),
      note: parsed.data.note || null,
    },
  });
  res.json(presentShift(closed, totals));
});

// GET /api/shifts?from=&to=&limit= — shift history (own, or everyone's
// with the reports right), newest first.
router.get('/', async (req, res) => {
  const all = hasPerm(req.user, 'reports');
  const where = all ? {} : { userId: req.user.id };
  if (typeof req.query.from === 'string' || typeof req.query.to === 'string') {
    const { start, end } = dayRange(typeof req.query.to === 'string' ? req.query.to : new Date());
    where.openedAt = { lt: end };
    if (typeof req.query.from === 'string') where.openedAt.gte = dayRange(req.query.from).start;
    else where.openedAt.gte = start;
  }
  const shifts = await prisma.shift.findMany({
    where,
    orderBy: { openedAt: 'desc' },
    take: Math.min(Number(req.query.limit) || 50, 200),
  });
  res.json(shifts.map((sh) => presentShift(sh)));
});

// GET /api/shifts/:id — one shift with live/final drawer totals
// (own shift, or anyone's with the reports right).
router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid shift id' });
  const shift = await prisma.shift.findUnique({ where: { id } });
  if (!shift) return res.status(404).json({ error: 'Shift not found' });
  if (shift.userId !== req.user.id && !hasPerm(req.user, 'reports')) {
    return res.status(403).json({ error: 'You can only view your own shifts' });
  }
  res.json(presentShift(shift, await shiftTotals(shift)));
});

module.exports = router;
