// Customer credit (udharo) rules: limits, due dates, ledger, overdue
// (CREDIT-001..005). Pure helpers — routes/checkout do the DB work.
const { round2 } = require('./pricing');

const DEFAULT_CREDIT_DUE_DAYS = 30;

// Would owing `newTotalDue` break this customer's limit? null limit = no
// limit; 0 = no credit at all. Only blocks INCREASING past the limit, so a
// customer already over (limit lowered later) can still pay down / buy cash.
function creditLimitBreach(customer, currentDue, newTotalDue) {
  if (!customer || customer.creditLimit == null) return null;
  const limit = round2(customer.creditLimit);
  if (newTotalDue <= limit + 0.004) return null;
  if (newTotalDue <= currentDue + 0.004) return null;
  return {
    limit,
    currentDue: round2(currentDue),
    newTotalDue: round2(newTotalDue),
    excess: round2(newTotalDue - limit),
    available: round2(Math.max(0, limit - currentDue)),
  };
}

function creditLimitError(customer, breach) {
  return Object.assign(
    new Error(
      `Credit limit exceeded for ${customer.name}: limit Rs. ${breach.limit}, ` +
      `already owes Rs. ${breach.currentDue}, this bill would make it Rs. ${breach.newTotalDue}. ` +
      `Collect at least Rs. ${breach.excess} more now, or an admin can raise the limit.`
    ),
    { status: 409, code: 'CREDIT_LIMIT_EXCEEDED' }
  );
}

// Due date for a new credit amount: explicit client date wins, else the
// customer's creditDueDays, else the shop default.
function resolveDueDate({ explicit, customer, now = new Date() }) {
  if (explicit) {
    const d = new Date(explicit);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const days = customer?.creditDueDays ?? DEFAULT_CREDIT_DUE_DAYS;
  return new Date(now.getTime() + Math.max(0, days) * 86400000);
}

// FIFO allocation of settlements against due invoices (oldest first), the
// same convention the udharo book already uses. Returns per-invoice
// remaining amounts with due dates + overdue flags.
function allocateDueInvoices(invoices, totalDue, now = new Date()) {
  const sorted = [...invoices].sort(
    (a, b) => new Date(a.createdAt) - new Date(b.createdAt) || a.id - b.id
  );
  const incurred = round2(sorted.reduce((s, i) => s + i.dueAmount, 0));
  let settledLeft = Math.max(0, round2(incurred - totalDue));
  const rows = [];
  for (const inv of sorted) {
    const consumed = Math.min(settledLeft, inv.dueAmount);
    settledLeft = round2(settledLeft - consumed);
    const remaining = round2(inv.dueAmount - consumed);
    if (remaining <= 0.004) continue;
    const dueDate = inv.dueDate
      ? new Date(inv.dueDate)
      : new Date(new Date(inv.createdAt).getTime() + DEFAULT_CREDIT_DUE_DAYS * 86400000);
    const overdueDays = Math.floor((now - dueDate) / 86400000);
    rows.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerId: inv.customerId,
      billedAt: inv.createdAt,
      dueDate,
      dueAmount: round2(inv.dueAmount),
      remaining,
      overdue: overdueDays > 0,
      overdueDays: Math.max(0, overdueDays),
    });
  }
  return rows;
}

// Builds a chronological customer ledger with running due balance.
// Events: credit purchases (+dueAmount), repayments (-), refunds applied
// to due (-, DUE_ADJUST), manual adjustments (+/-). Cash purchases are
// listed for context with delta 0 when includeCashPurchases is set.
function buildLedger({ invoices = [], duePayments = [], returns = [], adjustments = [] }) {
  const events = [];
  for (const inv of invoices) {
    if (inv.status === 'CANCELLED') {
      events.push({
        at: inv.cancelledAt || inv.createdAt, type: 'CANCELLED_BILL',
        label: `Bill ${inv.invoiceNumber} cancelled`, reference: inv.invoiceNumber,
        amount: round2(inv.totalAmount), delta: 0, invoiceId: inv.id,
      });
      continue;
    }
    events.push({
      at: inv.createdAt, type: inv.dueAmount > 0 ? 'CREDIT_PURCHASE' : 'PURCHASE',
      label: inv.dueAmount > 0
        ? `Bill ${inv.invoiceNumber} — Rs. ${round2(inv.dueAmount)} on udharo`
        : `Bill ${inv.invoiceNumber}`,
      reference: inv.invoiceNumber, amount: round2(inv.totalAmount),
      delta: round2(inv.dueAmount || 0), dueDate: inv.dueDate || null, invoiceId: inv.id,
    });
    if (inv.refundMode === 'CREDIT' && inv.refundValue > 0) {
      events.push({
        at: inv.createdAt, type: 'DENA_BAKI',
        label: `Bill ${inv.invoiceNumber} — Rs. ${round2(inv.refundValue)} dena baki (we owe customer)`,
        reference: inv.invoiceNumber, amount: round2(inv.refundValue),
        delta: round2(-inv.refundValue), invoiceId: inv.id,
      });
    }
    if (inv.creditApplied > 0) {
      events.push({
        at: inv.createdAt, type: 'DENA_BAKI_USED',
        label: `Bill ${inv.invoiceNumber} — dena baki used Rs. ${round2(inv.creditApplied)}`,
        reference: inv.invoiceNumber, amount: round2(inv.creditApplied),
        delta: round2(inv.creditApplied), invoiceId: inv.id,
      });
    }
    if (inv.previousDuePaid > 0) {
      // Recorded as a CustomerDuePayment too — skip here to avoid double count.
    }
  }
  for (const p of duePayments) {
    events.push({
      at: p.createdAt, type: 'REPAYMENT',
      label: p.note ? `Repayment (${p.note})` : 'Repayment',
      reference: p.method || null, amount: round2(p.amount), delta: round2(-p.amount),
      by: p.createdByName || null,
    });
  }
  for (const r of returns) {
    if (r.refundMethod === 'DUE_ADJUST') {
      events.push({
        at: r.createdAt, type: 'REFUND_TO_DUE',
        label: `Return on bill ${r.invoice?.invoiceNumber || r.invoiceId} adjusted against due`,
        reference: r.invoice?.invoiceNumber || null, amount: round2(r.totalRefund),
        delta: round2(-r.totalRefund), invoiceId: r.invoiceId,
      });
    } else {
      events.push({
        at: r.createdAt, type: 'REFUND',
        label: `Return refund on bill ${r.invoice?.invoiceNumber || r.invoiceId}`,
        reference: r.invoice?.invoiceNumber || null, amount: round2(r.totalRefund),
        delta: 0, invoiceId: r.invoiceId,
      });
    }
  }
  for (const a of adjustments) {
    const denaPaid = /^Dena baki paid/.test(a.reason || '');
    events.push({
      at: a.createdAt, type: denaPaid ? 'DENA_BAKI_PAID' : 'ADJUSTMENT',
      label: denaPaid ? a.reason : `Adjustment: ${a.reason}`,
      reference: null, amount: round2(Math.abs(a.amount)),
      // Net balance = lina baki - dena baki: paying dena baki raises net.
      delta: denaPaid ? round2(-a.amount) : round2(a.amount),
      by: a.createdByName || null,
    });
  }
  events.sort((a, b) => new Date(a.at) - new Date(b.at));
  let balance = 0;
  for (const e of events) {
    balance = round2(balance + e.delta);
    e.runningBalance = balance;
  }
  return { events, computedBalance: balance };
}

module.exports = {
  DEFAULT_CREDIT_DUE_DAYS, creditLimitBreach, creditLimitError,
  resolveDueDate, allocateDueInvoices, buildLedger,
};
