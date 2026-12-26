const { round2 } = require('./pricing');
const { httpError } = require('./http');

// What a bill nets to once returns and spent store credit are taken off the
// sale. Positive net = what the customer still pays; negative = owed back.
function netOfSale({ saleTotal, returnValue, creditApplied }) {
  const netBill = round2(saleTotal - returnValue - creditApplied);
  return { netBill, payable: round2(Math.max(0, netBill)), grossRefund: round2(Math.max(0, -netBill)) };
}

// Split-tender allocations from the client: dedupe repeated methods by
// summing, drop zero rows, round to paise. Returns [] for no allocations.
function normalizePayments(payments) {
  if (!Array.isArray(payments)) return [];
  const byMethod = new Map();
  for (const p of payments) {
    if (!p || !p.method) continue;
    const amount = round2(Math.max(0, Number(p.amount) || 0));
    if (amount <= 0) continue;
    byMethod.set(p.method, round2((byMethod.get(p.method) || 0) + amount));
  }
  return [...byMethod.entries()].map(([method, amount]) => ({ method, amount }));
}

// Every source of money on the bill (cash tendered, and any gross refund from
// returns/credit) goes into ONE pool, allocated goods first, then the old due,
// then whatever is left goes back as change (ordinary sale) or refund (a bill
// whose net was a return overage). Pooling the refund lets a return worth more
// than the purchase fund an old-due clearance with no fresh cash changing hands.
// Frontend mirror: frontend/lib/settle.ts.
//
// Split tender: pass `payments: [{method, amount}]` instead of tenderedCash.
// Rules: non-cash allocations may not exceed the collect total (payable +
// duePaidIntent) — non-cash cannot produce change; change comes only from
// cash over-tender; a shortfall becomes due exactly as today. A true split
// (>1 method) on a refund bill is rejected: pooling a gross refund across
// methods has no safe allocation order. A single allocation keeps the old
// pooling semantics. Split mode additionally returns tenderedTotal and
// appliedPayments (per-method applied amounts, cash net of change) for
// InvoicePayment rows; the base fields are identical in shape to before.
function allocateTender({ payable, grossRefund, duePaidIntent, tenderedCash, payments }) {
  const allocations = normalizePayments(payments);
  const splitMode = allocations.length > 0;

  let tenderedTotal;
  let cashTendered = 0;
  let nonCashTotal = 0;
  if (splitMode) {
    if (allocations.length > 1 && grossRefund > 0) {
      throw httpError('split payment not available on refund bills', 400);
    }
    for (const a of allocations) {
      if (a.method === 'CASH') cashTendered = round2(cashTendered + a.amount);
      else nonCashTotal = round2(nonCashTotal + a.amount);
    }
    const collectTotal = round2(payable + duePaidIntent);
    if (nonCashTotal > collectTotal) {
      throw httpError('Non-cash payment cannot exceed the amount to collect', 400);
    }
    tenderedTotal = round2(cashTendered + nonCashTotal);
  } else {
    tenderedTotal = round2(tenderedCash || 0);
    cashTendered = tenderedTotal;
  }

  const pool = round2(tenderedTotal + grossRefund);
  const amountPaid = round2(Math.min(pool, payable));
  const afterGoods = round2(Math.max(0, pool - amountPaid));
  const previousDuePaid = round2(Math.min(duePaidIntent, afterGoods));
  const leftover = round2(Math.max(0, afterGoods - previousDuePaid));

  // Change is only ever cash handed back: non-cash is capped at the collect
  // total above, so any leftover beyond the applied total is cash excess.
  // Applied order: non-cash first (it cannot be change), then cash.
  const appliedTotal = round2(amountPaid + previousDuePaid);
  const nonCashApplied = round2(Math.min(nonCashTotal, appliedTotal));
  const cashApplied = round2(Math.min(cashTendered, Math.max(0, appliedTotal - nonCashApplied)));
  const cashExcess = round2(Math.max(0, cashTendered - cashApplied));

  const result = {
    amountPaid,
    previousDuePaid,
    changeDue: grossRefund > 0 ? 0 : round2(Math.min(leftover, cashExcess)),
    refundValue: grossRefund > 0 ? leftover : 0,
    // Paying short of the payable becomes a new due.
    dueAmount: round2(Math.max(0, payable - amountPaid)),
  };
  if (!splitMode) return result;

  // Per-method applied amounts (cash net of change) for InvoicePayment rows.
  // Non-cash applies in allocation order up to the applied total.
  let remainingNonCash = nonCashApplied;
  const appliedPayments = [];
  for (const a of allocations) {
    let applied;
    if (a.method === 'CASH') {
      applied = cashApplied;
    } else {
      applied = round2(Math.min(a.amount, remainingNonCash));
      remainingNonCash = round2(remainingNonCash - applied);
    }
    if (applied > 0) appliedPayments.push({ method: a.method, amount: applied });
  }
  return { ...result, tenderedTotal, appliedPayments };
}

module.exports = { netOfSale, allocateTender, normalizePayments };
