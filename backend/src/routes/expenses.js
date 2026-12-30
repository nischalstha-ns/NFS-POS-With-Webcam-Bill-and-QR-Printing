const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin, isManagerOrAdmin } = require('../middleware/auth');
const { round2 } = require('../lib/pricing');
const { EXPENSE_CATEGORIES, normalizeCategory } = require('../lib/expenses');
const { dayKey, dayRange, rangeFromQuery, parseEntryDate, isToday } = require('../lib/dayRange');
const { httpError } = require('../lib/http');

const router = express.Router();
router.use(requireAuth);

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Request failed', ...(e.code ? { code: e.code } : {}) });
  }
};
const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw httpError('Invalid id');
  return id;
};
const isAdmin = (req) => req.user.role === 'admin';

const expenseSchema = z.object({
  category: z.string().trim().min(1).max(40),
  amount: z.number().positive().max(100_000_000),
  note: z.string().trim().max(300).optional().or(z.literal('')),
  // 'YYYY-MM-DD' or ISO datetime; defaults to now (today).
  date: z.string().trim().max(40).optional(),
  // True only when the cash physically came out of the till drawer: then a
  // shift OUT movement is recorded so expected cash stays honest. Default
  // false (paid from pocket/bank) — expense still counts in profit/day-end.
  paidFromDrawer: z.boolean().optional(),
});

function parseExpense(body, { partial = false } = {}) {
  const schema = partial ? expenseSchema.partial() : expenseSchema;
  const p = schema.safeParse(body);
  if (!p.success) throw httpError('Invalid input');
  const data = { ...p.data };
  if (data.category !== undefined) {
    const category = normalizeCategory(data.category);
    if (!category) {
      throw httpError(`Unknown expense category — use one of: ${EXPENSE_CATEGORIES.map((c) => c.key).join(', ')} (Nepali bhada/chiya/bijuli/talab also accepted)`);
    }
    data.category = category;
  }
  if (data.amount !== undefined) data.amount = round2(data.amount);
  if (data.date !== undefined) {
    const date = parseEntryDate(data.date);
    if (!date) throw httpError('Invalid date — use YYYY-MM-DD');
    data.date = date;
  }
  if (data.note !== undefined) data.note = data.note || null;
  return data;
}

// Cashiers work with today's kharcha only; admins see any range.
function visibleRange(req) {
  if (!isAdmin(req)) return dayRange(new Date());
  return rangeFromQuery(req.query.from, req.query.to, 0);
}

// GET /api/expenses/categories — canonical keys + English/Nepali labels.
router.get('/categories', (req, res) => {
  res.json(EXPENSE_CATEGORIES.map(({ key, label, labelNe }) => ({ key, label, labelNe })));
});

// GET /api/expenses/summary?from=&to= — totals by category and by day.
// Cashier: forced to today regardless of from/to.
router.get('/summary', wrap(async (req, res) => {
  const { start, end, from, to } = visibleRange(req);
  const rows = await prisma.expense.findMany({
    where: { date: { gte: start, lt: end } },
    select: { category: true, amount: true, date: true },
    orderBy: { date: 'asc' },
  });
  const byCategoryMap = new Map(EXPENSE_CATEGORIES.map((c) => [c.key, { category: c.key, label: c.label, labelNe: c.labelNe, total: 0, count: 0 }]));
  const byDayMap = new Map();
  let total = 0;
  for (const r of rows) {
    total = round2(total + r.amount);
    const cat = byCategoryMap.get(r.category) || { category: r.category, label: r.category, labelNe: r.category, total: 0, count: 0 };
    cat.total = round2(cat.total + r.amount);
    cat.count += 1;
    byCategoryMap.set(r.category, cat);
    const key = dayKey(r.date);
    const day = byDayMap.get(key) || { date: key, total: 0, count: 0 };
    day.total = round2(day.total + r.amount);
    day.count += 1;
    byDayMap.set(key, day);
  }
  res.json({
    from: from || dayKey(start),
    to: to || dayKey(new Date(end.getTime() - 1)),
    total,
    count: rows.length,
    byCategory: [...byCategoryMap.values()],
    byDay: [...byDayMap.values()],
  });
}));

// GET /api/expenses?from=&to=&category=&limit=&offset=
// Cashier: today only. Admin: any range (defaults to today).
router.get('/', wrap(async (req, res) => {
  const { start, end } = visibleRange(req);
  const where = { date: { gte: start, lt: end } };
  if (req.query.category) {
    const category = normalizeCategory(String(req.query.category));
    if (!category) throw httpError('Unknown expense category');
    where.category = category;
  }
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const [items, agg] = await Promise.all([
    prisma.expense.findMany({ where, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: limit, skip: offset }),
    prisma.expense.aggregate({ where, _sum: { amount: true }, _count: true }),
  ]);
  res.json({ expenses: items, items, total: round2(agg._sum.amount || 0), count: agg._count, limit, offset });
}));

// POST /api/expenses — cashier or admin. Cashier entries are always today.
// Large cash-out needs a manager/admin (audit 70): a cashier recording
// small kharcha is daily work, but a five-figure drawer expense is an
// owner decision. Non-drawer expenses are unaffected.
const CASHIER_DRAWER_EXPENSE_LIMIT = 10000;
router.post('/', wrap(async (req, res) => {
  const data = parseExpense(req.body);
  if (data.paidFromDrawer && data.amount > CASHIER_DRAWER_EXPENSE_LIMIT && !isManagerOrAdmin(req.user)) {
    throw httpError(`Drawer expenses over ${CASHIER_DRAWER_EXPENSE_LIMIT} need a manager or admin`, 403);
  }
  const date = data.date || new Date();
  if (!isAdmin(req) && !isToday(date)) {
    throw httpError('Cashiers can only record today\'s expenses — ask an admin for a backdated entry', 403);
  }
  const created = await prisma.$transaction(async (tx) => {
    // Link to the creator's open shift when the expense is today's, so the
    // day-end/shift view can show it. Backdated entries never join a shift.
    const openShift = isToday(date)
      ? await tx.shift.findFirst({ where: { userId: req.user.id, closedAt: null }, select: { id: true } })
      : null;
    const expense = await tx.expense.create({
      data: {
        category: data.category,
        amount: data.amount,
        note: data.note ?? null,
        date,
        // Keep the drawer's intent even with no open shift (audit 66 #2):
        // day-summary counts a paidFromDrawer expense with no shift as
        // unshifted cash out instead of silently dropping it. The OUT
        // movement below is only for the open-shift case.
        paidFromDrawer: Boolean(data.paidFromDrawer),
        shiftId: openShift?.id ?? null,
        createdById: req.user.id,
        createdByName: req.user.name,
      },
    });
    if (expense.paidFromDrawer && openShift) {
      await tx.shiftMovement.create({
        data: { shiftId: openShift.id, type: 'OUT', amount: expense.amount, note: `Expense: ${expense.category}${expense.note ? ` — ${expense.note}` : ''}` },
      });
    }
    return expense;
  });
  res.status(201).json(created);
}));

router.get('/:id', wrap(async (req, res) => {
  const expense = await prisma.expense.findUnique({ where: { id: idParam(req) } });
  if (!expense) throw httpError('Expense not found', 404);
  if (!isAdmin(req) && !isToday(expense.date)) throw httpError('Cashiers can only see today\'s expenses', 403);
  res.json(expense);
}));

// Edit/delete: admin only (a cashier mistake is fixed by the owner, the
// audit trail of who entered it stays in createdBy*).
const updateExpense = wrap(async (req, res) => {
  const data = parseExpense(req.body, { partial: true });
  delete data.paidFromDrawer; // drawer movement already recorded; not retro-editable
  if (Object.keys(data).length === 0) throw httpError('Nothing to update');
  try {
    res.json(await prisma.expense.update({ where: { id: idParam(req) }, data }));
  } catch (e) {
    if (e.code === 'P2025') throw httpError('Expense not found', 404);
    throw e;
  }
});
router.patch('/:id', requireAdmin, updateExpense);
router.put('/:id', requireAdmin, updateExpense);

router.delete('/:id', requireAdmin, wrap(async (req, res) => {
  try {
    await prisma.expense.delete({ where: { id: idParam(req) } });
  } catch (e) {
    if (e.code === 'P2025') throw httpError('Expense not found', 404);
    throw e;
  }
  res.status(204).end();
}));

module.exports = router;
