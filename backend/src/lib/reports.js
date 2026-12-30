// Reporting queries. Aggregations that don't depend on timezone run in SQL;
// day / hour bucketing is done in JS in the till's local timezone (stored
// timestamps are UTC), over narrow selected columns only.
const prisma = require('./prisma');
const { round2 } = require('./pricing');

const { getSettings } = require('./settings');
const { httpError } = require('./http');
const { csvCell } = require('./format');
const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

// Local-midnight bounds from YYYY-MM-DD strings; `to` is inclusive.
// Strict YYYY-MM-DD: rejects rollover dates like 2026-02-30, which
// `new Date()` would silently turn into 2026-03-02 (SEC-004 spot-audit).
function parseDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
  const d = new Date(`${value}T00:00:00`);
  return dayKey(d) === value ? d : null;
}

function parseRange(from, to, defaultDays = 30) {
  if (from && !parseDay(from)) throw httpError('"from" must be a valid YYYY-MM-DD date', 400);
  if (to && !parseDay(to)) throw httpError('"to" must be a valid YYYY-MM-DD date', 400);
  const end = to ? parseDay(to) : new Date(new Date().setHours(0, 0, 0, 0));
  end.setDate(end.getDate() + 1); // exclusive upper bound
  let start;
  if (from) start = parseDay(from);
  else {
    start = new Date(end);
    start.setDate(start.getDate() - defaultDays);
  }
  if (!(start < end)) throw httpError('"from" must be before "to"', 400);
  if ((end - start) / 86400000 > 800) throw httpError('Range too large (max ~2 years)', 400);
  return { start, end };
}

async function totalsFor(start, end) {
  const [inv] = await prisma.$queryRaw`
    SELECT COUNT(*) AS bills, COALESCE(SUM(totalAmount),0) AS revenue, COALESCE(SUM(taxAmount),0) AS tax,
           COALESCE(SUM(returnValue),0) AS returns, COALESCE(SUM(discountAmount),0) AS discounts
    FROM Invoice WHERE createdAt >= ${start} AND createdAt < ${end} AND status != 'CANCELLED'`;
  const [cost] = await prisma.$queryRaw`
    SELECT COALESCE(SUM(ii.costPrice * ii.quantity),0) AS cost, COALESCE(SUM(ii.total - ii.taxAmount),0) AS net
    FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
    WHERE i.createdAt >= ${start} AND i.createdAt < ${end} AND i.status != 'CANCELLED'`;
  // Shop kharcha in the same window: profit that ignores rent/tea/talab
  // lies, so netProfit deducts expenses. grossProfit keeps its old meaning
  // (sales margin only) — existing fields are unchanged, these are added.
  const exp = await prisma.expense.aggregate({
    where: { date: { gte: start, lt: end } },
    _sum: { amount: true },
    _count: true,
  });
  const expenses = round2(exp._sum.amount || 0);
  const bills = Number(inv.bills);
  const revenue = round2(Number(inv.revenue));
  const netSales = round2(Number(cost.net));
  const costV = round2(Number(cost.cost));
  const grossProfit = round2(netSales - costV);
  return {
    bills,
    revenue,
    tax: round2(Number(inv.tax)),
    returns: round2(Number(inv.returns)),
    discounts: round2(Number(inv.discounts)),
    netSales,
    cost: costV,
    grossProfit,
    expenses,
    expenseTotal: expenses,
    expenseCount: exp._count,
    netProfit: round2(grossProfit - expenses),
    marginPct: netSales > 0 ? round2((grossProfit / netSales) * 100) : 0,
    avgBill: bills > 0 ? round2(revenue / bills) : 0,
  };
}

const delta = (cur, prev) => (prev > 0 ? round2(((cur - prev) / prev) * 100) : cur > 0 ? 100 : 0);

async function overview(from, to) {
  const { start, end } = parseRange(from, to);
  const span = end - start;
  const prevStart = new Date(start.getTime() - span);
  const [totals, previous, invoices, categories, products, expenseRows] = await Promise.all([
    totalsFor(start, end),
    totalsFor(prevStart, start),
    prisma.invoice.findMany({ where: { createdAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } }, select: { createdAt: true, totalAmount: true } }),
    prisma.$queryRaw`
      SELECT COALESCE(p.category,'Uncategorised') AS category, SUM(ii.quantity) AS qty,
             SUM(ii.total - ii.taxAmount) AS net, SUM(ii.costPrice * ii.quantity) AS cost
      FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId JOIN Product p ON p.id = ii.productId
      WHERE i.createdAt >= ${start} AND i.createdAt < ${end} AND i.status != 'CANCELLED'
      GROUP BY COALESCE(p.category,'Uncategorised') ORDER BY net DESC`,
    prisma.$queryRaw`
      SELECT ii.productId AS id, ii.name AS name, SUM(ii.quantity) AS qty,
             SUM(ii.total - ii.taxAmount) AS net, SUM(ii.costPrice * ii.quantity) AS cost
      FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
      WHERE i.createdAt >= ${start} AND i.createdAt < ${end} AND i.status != 'CANCELLED'
      GROUP BY ii.productId, ii.name ORDER BY net DESC LIMIT 15`,
    prisma.expense.findMany({ where: { date: { gte: start, lt: end } }, select: { date: true, amount: true } }),
  ]);

  // daily series (zero-filled) + hour x weekday heatmap, local time
  const daily = new Map();
  for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) daily.set(dayKey(d), { date: dayKey(d), revenue: 0, bills: 0, expenses: 0 });
  for (const e of expenseRows) {
    const b = daily.get(dayKey(e.date));
    if (b) b.expenses = round2(b.expenses + e.amount);
  }
  const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ bills: 0, revenue: 0 })));
  for (const i of invoices) {
    const b = daily.get(dayKey(i.createdAt));
    if (b) {
      b.revenue = round2(b.revenue + i.totalAmount);
      b.bills += 1;
    }
    const d = new Date(i.createdAt);
    const cell = heat[d.getDay()][d.getHours()];
    cell.bills += 1;
    cell.revenue = round2(cell.revenue + i.totalAmount);
  }
  const shape = (r) => {
    const net = round2(Number(r.net));
    const cost = round2(Number(r.cost));
    const profit = round2(net - cost);
    return { ...r, qty: Number(r.qty), net, cost, profit, marginPct: net > 0 ? round2((profit / net) * 100) : 0 };
  };
  return {
    range: { from: dayKey(start), to: dayKey(new Date(end.getTime() - 1)) },
    totals,
    previous,
    deltas: {
      revenue: delta(totals.revenue, previous.revenue),
      grossProfit: delta(totals.grossProfit, previous.grossProfit),
      netProfit: delta(totals.netProfit, previous.netProfit),
      expenses: delta(totals.expenses, previous.expenses),
      bills: delta(totals.bills, previous.bills),
      avgBill: delta(totals.avgBill, previous.avgBill),
    },
    daily: [...daily.values()],
    heatmap: heat, // [weekday 0=Sun][hour]
    categories: categories.map(shape),
    topProducts: products.map(shape),
  };
}

// today vs yesterday / this week vs last / this month vs last
async function compare(period) {
  const now = new Date();
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let curStart, prevStart, curEnd;
  if (period === 'day') {
    curStart = sod;
    prevStart = new Date(sod.getTime() - 86400000);
  } else if (period === 'week') {
    curStart = new Date(sod);
    curStart.setDate(sod.getDate() - ((sod.getDay() + 6) % 7)); // Monday
    prevStart = new Date(curStart);
    prevStart.setDate(prevStart.getDate() - 7);
  } else {
    curStart = new Date(now.getFullYear(), now.getMonth(), 1);
    prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  }
  curEnd = new Date(sod.getTime() + 86400000);
  // Same elapsed length for a fair like-for-like comparison.
  const elapsed = curEnd - curStart;
  const prevEnd = new Date(prevStart.getTime() + elapsed);
  const [current, previous] = await Promise.all([totalsFor(curStart, curEnd), totalsFor(prevStart, prevEnd)]);
  return {
    period,
    current,
    previous,
    deltas: { revenue: delta(current.revenue, previous.revenue), grossProfit: delta(current.grossProfit, previous.grossProfit), netProfit: delta(current.netProfit, previous.netProfit), expenses: delta(current.expenses, previous.expenses), bills: delta(current.bills, previous.bills) },
  };
}

// ---------------- GSTR-1 / tax summary ----------------

const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

async function gstr1(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw httpError('month must be YYYY-MM', 400);
  const [y, m] = month.split('-').map(Number);
  const start = new Date(y, m - 1, 1);
  const end = new Date(y, m, 1);
  const shop = await getSettings();
  const shopState = shop?.gstNumber?.slice(0, 2) || '';

  const lines = await prisma.$queryRaw`
    SELECT i.id AS invId, i.invoiceNumber, i.createdAt, i.customerName, i.customerGstin, i.totalAmount,
           ii.taxRate, ii.total, ii.taxAmount, ii.quantity, ii.unit, p.hsn AS hsn
    FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId JOIN Product p ON p.id = ii.productId
    WHERE i.createdAt >= ${start} AND i.createdAt < ${end} AND i.status != 'CANCELLED' ORDER BY i.id`;

  const b2bMap = new Map();
  const b2csMap = new Map();
  const hsnMap = new Map();
  for (const l of lines) {
    const taxable = round2(Number(l.total) - Number(l.taxAmount));
    const tax = Number(l.taxAmount);
    const rate = Number(l.taxRate);
    const pos = l.customerGstin ? String(l.customerGstin).slice(0, 2) : shopState;
    const inter = shopState && pos && pos !== shopState;
    if (l.customerGstin) {
      const k = `${l.invoiceNumber}|${rate}`;
      const row = b2bMap.get(k) || { gstin: l.customerGstin, receiver: l.customerName, invoiceNumber: l.invoiceNumber, date: dayKey(l.createdAt), invoiceValue: Number(l.totalAmount), placeOfSupply: pos, rate, taxable: 0, igst: 0, cgst: 0, sgst: 0 };
      row.taxable = round2(row.taxable + taxable);
      if (inter) row.igst = round2(row.igst + tax);
      else { row.cgst = round2(row.cgst + tax / 2); row.sgst = round2(row.sgst + tax / 2); }
      b2bMap.set(k, row);
    } else {
      const k = `${pos}|${rate}`;
      const row = b2csMap.get(k) || { type: 'OE', placeOfSupply: pos, rate, taxable: 0, igst: 0, cgst: 0, sgst: 0 };
      row.taxable = round2(row.taxable + taxable);
      row.cgst = round2(row.cgst + tax / 2);
      row.sgst = round2(row.sgst + tax / 2);
      b2csMap.set(k, row);
    }
    const hk = `${l.hsn || ''}|${l.unit || 'OTH'}|${rate}`;
    const h = hsnMap.get(hk) || { hsn: l.hsn || '', uqc: l.unit || 'OTH', rate, qty: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, value: 0 };
    h.qty = round2(h.qty + Number(l.quantity));
    h.taxable = round2(h.taxable + taxable);
    h.value = round2(h.value + Number(l.total));
    if (inter) h.igst = round2(h.igst + tax);
    else { h.cgst = round2(h.cgst + tax / 2); h.sgst = round2(h.sgst + tax / 2); }
    hsnMap.set(hk, h);
  }

  const cancelledDocs = await prisma.invoice.count({
    where: { createdAt: { gte: start, lt: end }, status: 'CANCELLED' },
  });
  const docs = await prisma.invoice.aggregate({
    where: { createdAt: { gte: start, lt: end } },
    _min: { invoiceNumber: true },
    _max: { invoiceNumber: true },
    _count: true,
  });
  const returns = await prisma.return.findMany({
    where: { createdAt: { gte: start, lt: end } },
    include: { invoice: { select: { invoiceNumber: true, customerGstin: true } } },
  });

  return {
    month,
    gstin: shop?.gstNumber || null,
    b2b: [...b2bMap.values()],
    b2cs: [...b2csMap.values()],
    hsn: [...hsnMap.values()],
    docs: { from: docs._min.invoiceNumber, to: docs._max.invoiceNumber, total: docs._count, cancelled: cancelledDocs },
    creditNotes: returns.map((r) => ({ date: dayKey(r.createdAt), originalInvoice: r.invoice.invoiceNumber, gstin: r.invoice.customerGstin, value: round2(r.totalRefund) })),
    notice: 'Prepared from POS data for the GST offline tool / your accountant. Credit notes are listed for adjustment; review before filing.',
  };
}

function gstr1Csv(report, section) {
  const sections = {
    b2b: [['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Rate', 'Taxable Value', 'IGST', 'CGST', 'SGST'], ...report.b2b.map((r) => [r.gstin, r.receiver, r.invoiceNumber, r.date, r.invoiceValue, r.placeOfSupply, r.rate, r.taxable, r.igst, r.cgst, r.sgst])],
    b2cs: [['Type', 'Place Of Supply', 'Rate', 'Taxable Value', 'IGST', 'CGST', 'SGST'], ...report.b2cs.map((r) => [r.type, r.placeOfSupply, r.rate, r.taxable, r.igst, r.cgst, r.sgst])],
    hsn: [['HSN', 'UQC', 'Total Quantity', 'Total Value', 'Taxable Value', 'Rate', 'IGST', 'CGST', 'SGST'], ...report.hsn.map((r) => [r.hsn, r.uqc, r.qty, r.value, r.taxable, r.rate, r.igst, r.cgst, r.sgst])],
    docs: [['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'], ['Invoices for outward supply', report.docs.from || '', report.docs.to || '', report.docs.total, report.docs.cancelled]],
    cdn: [['Date', 'Original invoice', 'GSTIN', 'Credit note value'], ...report.creditNotes.map((r) => [r.date, r.originalInvoice, r.gstin || '', r.value])],
  };
  if (!sections[section]) throw httpError('section must be b2b, b2cs, hsn, docs or cdn', 400);
  return toCsv(sections[section]);
}

// Region-neutral tax summary (VAT / sales tax): taxable value and tax by rate.
async function taxSummaryCsv(from, to) {
  const { start, end } = parseRange(from, to);
  const rows = await prisma.$queryRaw`
    SELECT ii.taxRate AS rate, SUM(ii.total - ii.taxAmount) AS taxable, SUM(ii.taxAmount) AS tax, SUM(ii.total) AS gross
    FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
    WHERE i.createdAt >= ${start} AND i.createdAt < ${end} AND i.status != 'CANCELLED' GROUP BY ii.taxRate ORDER BY ii.taxRate`;
  return toCsv([['Tax rate %', 'Taxable value', 'Tax', 'Gross'], ...rows.map((r) => [r.rate, round2(Number(r.taxable)), round2(Number(r.tax)), round2(Number(r.gross))])]);
}

// ---------------- Dead stock (clearance list) ----------------
// In-stock products/variants with no sale for `days`+ days (60/90 typical).
// Money locked on the shelf = stock x cost. Suggested discount grows with
// idle time; suggestedPrice may fall below cost on very old stock (flagged
// belowCost) — clearing at a small loss beats rotting forever, owner's call.
function suggestedDiscountPct(daysIdle) {
  if (daysIdle >= 180) return 50;
  if (daysIdle >= 120) return 40;
  if (daysIdle >= 90) return 30;
  if (daysIdle >= 60) return 20;
  return 10;
}

async function deadStock(days = 60, { limit = 200, includeNfsCode = false } = {}) {
  const threshold = Math.min(3650, Math.max(1, Math.floor(Number(days) || 60)));
  const now = new Date();
  const [products, lastSales] = await Promise.all([
    prisma.product.findMany({
      where: { stock: { gt: 0 } },
      include: { variants: { where: { stock: { gt: 0 } } } },
    }),
    prisma.$queryRaw`
      SELECT ii.productId AS productId, ii.variantId AS variantId, MAX(i.createdAt) AS lastSaleAt
      FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
      GROUP BY ii.productId, ii.variantId`,
  ]);
  const lastByKey = new Map();
  for (const r of lastSales) {
    const at = r.lastSaleAt ? new Date(r.lastSaleAt) : null;
    if (!at) continue;
    const key = `${r.productId}:${r.variantId ?? ''}`;
    if (!lastByKey.get(key) || at > lastByKey.get(key)) lastByKey.set(key, at);
    // Product-level last sale across all its variants.
    const pKey = `${r.productId}:`;
    if (!lastByKey.get(pKey) || at > lastByKey.get(pKey)) lastByKey.set(pKey, at);
  }
  const items = [];
  const push = ({ product, variant, stock, sellingPrice, createdAt }) => {
    const lastSaleAt = lastByKey.get(`${product.id}:${variant?.id ?? ''}`) || null;
    const idleSince = lastSaleAt || new Date(createdAt);
    const daysIdle = Math.floor((now - idleSince) / 86400000);
    if (daysIdle < threshold) return;
    const costPrice = round2(product.purchasePrice || 0);
    const pct = suggestedDiscountPct(daysIdle);
    const suggestedPrice = round2(sellingPrice * (1 - pct / 100));
    items.push({
      productId: product.id,
      variantId: variant?.id ?? null,
      name: product.name,
      variantLabel: variant
        ? [variant.size && `Size ${variant.size}`, variant.color, variant.customValue].filter(Boolean).join(' · ') || null
        : null,
      barcode: variant?.barcode || product.barcode,
      ...(includeNfsCode ? { nfsCode: product.nfsCode } : {}),
      category: product.category,
      stock,
      costPrice,
      purchasePrice: costPrice,
      sellingPrice: round2(sellingPrice),
      stockValue: round2(stock * costPrice),
      retailValue: round2(stock * sellingPrice),
      lastSaleDate: lastSaleAt ? lastSaleAt.toISOString() : null,
      neverSold: !lastSaleAt,
      daysIdle,
      daysSinceLastSale: lastSaleAt ? daysIdle : null,
      suggestedDiscountPct: pct,
      suggestedPrice,
      belowCost: suggestedPrice < costPrice,
    });
  };
  for (const product of products) {
    if (product.variants.length > 0) {
      // Product.stock is the sum of variant stocks — variant rows only,
      // so locked value is never double-counted.
      for (const variant of product.variants) {
        push({ product, variant, stock: variant.stock, sellingPrice: variant.sellingPrice ?? product.sellingPrice, createdAt: variant.createdAt });
      }
    } else {
      push({ product, variant: null, stock: product.stock, sellingPrice: product.sellingPrice, createdAt: product.createdAt });
    }
  }
  items.sort((a, b) => b.stockValue - a.stockValue);
  const capped = items.slice(0, Math.min(1000, Math.max(1, limit)));
  return {
    days: threshold,
    generatedAt: now.toISOString(),
    count: items.length,
    totalStockValue: round2(items.reduce((s, i) => s + i.stockValue, 0)),
    totalRetailValue: round2(items.reduce((s, i) => s + i.retailValue, 0)),
    items: capped,
  };
}

// ---------------- Sales by cashier / product (REPORT) ----------------
// Cashier is the name snapshot stored on the invoice at checkout
// (Invoice.cashierName); API/storefront bills have none and group under
// "API / online". Cancelled bills never count.
async function salesByCashier(from, to) {
  const { start, end } = parseRange(from, to);
  const rows = await prisma.$queryRaw`
    SELECT COALESCE(NULLIF(i.cashierName,''), 'API / online') AS cashier,
           COUNT(*) AS bills, COALESCE(SUM(i.totalAmount),0) AS revenue,
           COALESCE(SUM(i.discountAmount),0) AS discounts,
           COALESCE(SUM(i.returnValue),0) AS returns,
           COALESCE(SUM(i.refundValue),0) AS refunds
    FROM Invoice i
    WHERE i.createdAt >= ${start} AND i.createdAt < ${end} AND i.status != 'CANCELLED'
    GROUP BY COALESCE(NULLIF(i.cashierName,''), 'API / online') ORDER BY revenue DESC`;
  const cashiers = rows.map((r) => {
    const bills = Number(r.bills);
    const revenue = round2(Number(r.revenue));
    return {
      cashier: r.cashier, bills, revenue,
      discounts: round2(Number(r.discounts)), returns: round2(Number(r.returns)),
      refunds: round2(Number(r.refunds)), avgBill: bills ? round2(revenue / bills) : 0,
    };
  });
  return { range: { from: dayKey(start), to: dayKey(new Date(end.getTime() - 1)) }, cashiers };
}

// Full product margin list (overview only shows top 15). Capped.
async function salesByProduct(from, to, limit = 100) {
  const { start, end } = parseRange(from, to);
  const cap = Math.min(500, Math.max(1, Math.floor(Number(limit) || 100)));
  const rows = await prisma.$queryRaw`
    SELECT ii.productId AS id, ii.name AS name, SUM(ii.quantity) AS qty,
           SUM(ii.total - ii.taxAmount) AS net, SUM(ii.costPrice * ii.quantity) AS cost
    FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
    WHERE i.createdAt >= ${start} AND i.createdAt < ${end} AND i.status != 'CANCELLED'
    GROUP BY ii.productId, ii.name ORDER BY net DESC LIMIT ${cap}`;
  const products = rows.map((r) => {
    const net = round2(Number(r.net));
    const cost = round2(Number(r.cost));
    const profit = round2(net - cost);
    return { id: r.id, name: r.name, qty: Number(r.qty), net, cost, profit, marginPct: net > 0 ? round2((profit / net) * 100) : 0 };
  });
  return { range: { from: dayKey(start), to: dayKey(new Date(end.getTime() - 1)) }, products };
}

// ---------------- Payment reconciliation (REPORT) ----------------
// What was billed vs what was actually collected, per tender, for a range.
// Collected comes from InvoicePayment rows (split bills included); legacy
// bills without payment rows fall back to paymentMethod/amountPaid, the
// same rule day-summary uses. Refunds are Return rows by refundMethod
// (DUE_ADJUST/BILL_OFFSET are not cash out of a tender and are reported
// separately). The gap billed-vs-collected is explained, not hidden:
// new udharo due + store credit applied + returns netted on bills.
const TENDERS = ['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR'];
async function paymentReconciliation(from, to) {
  const { start, end } = parseRange(from, to);
  const [invoices, returns, duePayments] = await Promise.all([
    prisma.invoice.findMany({
      where: { createdAt: { gte: start, lt: end }, status: { not: 'CANCELLED' } },
      select: {
        totalAmount: true, amountPaid: true, previousDuePaid: true, dueAmount: true,
        creditApplied: true, returnValue: true, paymentMethod: true,
        payments: { select: { method: true, amount: true } },
      },
    }),
    prisma.return.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: { totalRefund: true, refundMethod: true },
    }),
    prisma.customerDuePayment.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: { amount: true, method: true },
    }),
  ]);
  const collected = {};
  const add = (map, k, v) => { map[k] = round2((map[k] || 0) + v); };
  let billed = 0, newDue = 0, creditApplied = 0, returnValue = 0, previousDuePaid = 0;
  for (const i of invoices) {
    billed = round2(billed + i.totalAmount);
    newDue = round2(newDue + i.dueAmount);
    creditApplied = round2(creditApplied + i.creditApplied);
    returnValue = round2(returnValue + i.returnValue);
    previousDuePaid = round2(previousDuePaid + i.previousDuePaid);
    if (i.payments.length > 0) {
      // UDHARO is never a collected tender (checkout records the paid-now
      // portion under its real method); skip defensively so a stray row
      // can never inflate collected totals.
      for (const p of i.payments) if (p.method !== 'UDHARO') add(collected, p.method, p.amount);
    } else if (i.paymentMethod !== 'UDHARO' && i.amountPaid + i.previousDuePaid > 0) {
      // Legacy fallback. An udharo bill without payment rows collected
      // nothing identifiable now (full udharo, or paid-now tender unknown)
      // — its due portion is explained via newDue below, not collected.
      add(collected, i.paymentMethod, i.amountPaid + i.previousDuePaid);
    }
  }
  const refunds = {};
  const nonTenderRefunds = {};
  for (const r of returns) {
    if (TENDERS.includes(r.refundMethod)) add(refunds, r.refundMethod, r.totalRefund);
    else add(nonTenderRefunds, r.refundMethod, r.totalRefund);
  }
  const dueCollectedByMethod = {};
  for (const d of duePayments) add(dueCollectedByMethod, d.method || 'UNSPECIFIED', d.amount);
  const methods = [...new Set([...TENDERS, ...Object.keys(collected), ...Object.keys(refunds)])];
  const byMethod = methods.map((method) => ({
    method,
    collected: round2(collected[method] || 0),
    refunds: round2(refunds[method] || 0),
    net: round2((collected[method] || 0) - (refunds[method] || 0)),
  }));
  const totalCollected = round2(byMethod.reduce((s, m) => s + m.collected, 0));
  const totalRefunds = round2(byMethod.reduce((s, m) => s + m.refunds, 0));
  return {
    range: { from: dayKey(start), to: dayKey(new Date(end.getTime() - 1)) },
    bills: invoices.length,
    billed,
    byMethod,
    totalCollected,
    totalRefunds,
    netCollected: round2(totalCollected - totalRefunds),
    nonTenderRefunds,
    // Why collected != billed, in the open:
    explainedGap: { newDue, creditApplied, returnValue, previousDuePaid },
    dueCollected: round2(duePayments.reduce((s, d) => s + d.amount, 0)),
    dueCollectedByMethod,
  };
}

// ---------------- Inventory valuation (REPORT) ----------------
// Money sitting on the shelf at cost and at retail, by category. Variant
// rows carry the stock for variant products (Product.stock is their sum),
// so they are counted once — same rule as deadStock(). Damaged stock is
// valued separately and never mixed into sellable value.
async function inventoryValuation() {
  const products = await prisma.product.findMany({ include: { variants: true } });
  const byCategory = new Map();
  let units = 0, costValue = 0, retailValue = 0, damagedUnits = 0, damagedCostValue = 0, lowStock = 0;
  const addRow = (category, stock, cost, retail) => {
    const c = byCategory.get(category) || { category, units: 0, costValue: 0, retailValue: 0 };
    c.units = round2(c.units + stock);
    c.costValue = round2(c.costValue + stock * cost);
    c.retailValue = round2(c.retailValue + stock * retail);
    byCategory.set(category, c);
    units = round2(units + stock);
    costValue = round2(costValue + stock * cost);
    retailValue = round2(retailValue + stock * retail);
  };
  for (const p of products) {
    const category = p.category || 'Uncategorised';
    const cost = p.purchasePrice || 0;
    if (p.variants.length > 0) {
      for (const v of p.variants) {
        if (v.stock > 0) addRow(category, v.stock, cost, v.sellingPrice ?? p.sellingPrice);
        damagedUnits = round2(damagedUnits + (v.damagedStock || 0));
        damagedCostValue = round2(damagedCostValue + (v.damagedStock || 0) * cost);
      }
    } else if (p.stock > 0) {
      addRow(category, p.stock, cost, p.sellingPrice);
    }
    damagedUnits = round2(damagedUnits + (p.damagedStock || 0));
    damagedCostValue = round2(damagedCostValue + (p.damagedStock || 0) * cost);
    const threshold = p.lowStockThreshold ?? p.reorderPoint ?? 0;
    if (threshold > 0 && p.stock <= threshold) lowStock += 1;
  }
  const potentialProfit = round2(retailValue - costValue);
  return {
    generatedAt: new Date().toISOString(),
    productCount: products.length,
    units, costValue, retailValue, potentialProfit,
    marginPct: retailValue > 0 ? round2((potentialProfit / retailValue) * 100) : 0,
    damagedUnits, damagedCostValue,
    lowStockCount: lowStock,
    byCategory: [...byCategory.values()].sort((a, b) => b.costValue - a.costValue),
  };
}

// Product catalog export (FEATURE-006): the import format's mirror, so a
// shop can bulk-edit in a spreadsheet and re-import. Cost price included —
// this route sits behind the reports permission like every report.
async function inventoryExportCsv() {
  const products = await prisma.product.findMany({ orderBy: { name: 'asc' }, take: 20000 });
  const rows = [['barcode', 'sku', 'name', 'category', 'purchasePrice', 'sellingPrice', 'taxRate', 'stock', 'unit']];
  for (const p of products) {
    rows.push([p.barcode, p.sku || '', p.name, p.category || '', p.purchasePrice, p.sellingPrice, p.taxRate, p.stock, p.unit || '']);
  }
  return toCsv(rows);
}

// ---------------- Admin dashboard (one call) ----------------
// Daily / weekly / monthly revenue + profit, inventory value + low stock,
// best sellers and staff transactions for the dashboard. Reuses the same
// totalsFor/compare math as Reports so numbers never disagree between
// screens. Cancelled bills never count (totalsFor rule).
async function adminDashboard() {
  const [daily, weekly, monthly, inventory, best, staff, recent, low] = await Promise.all([
    compare('day'),
    compare('week'),
    compare('month'),
    inventoryValuation(),
    salesByProduct(undefined, undefined, 10),
    salesByCashier(undefined, undefined),
    prisma.invoice.findMany({
      where: { status: { not: 'CANCELLED' } },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: {
        id: true, invoiceNumber: true, customerName: true, cashierName: true,
        totalAmount: true, paymentMethod: true, status: true, createdAt: true,
      },
    }),
    prisma.product.findMany({
      where: { stock: { lte: 5 } },
      orderBy: { stock: 'asc' },
      take: 20,
      select: { id: true, name: true, barcode: true, stock: true, lowStockThreshold: true, reorderPoint: true },
    }),
  ]);
  // Per-product threshold wins over the flat query bound above.
  const lowStock = low.filter((p) => p.stock <= (p.lowStockThreshold ?? p.reorderPoint ?? 5));
  return {
    generatedAt: new Date().toISOString(),
    periods: { daily, weekly, monthly },
    inventory,
    lowStock,
    bestSellers: best.products,
    staffTransactions: staff.cashiers,
    recentTransactions: recent.map((i) => ({ ...i, cashierName: i.cashierName || 'API / online' })),
  };
}

module.exports = {
  overview, compare, gstr1, gstr1Csv, taxSummaryCsv, totalsFor, dayKey, parseRange, parseDay,
  deadStock, suggestedDiscountPct, salesByCashier, salesByProduct, paymentReconciliation,
  inventoryValuation, inventoryExportCsv, adminDashboard,
};
