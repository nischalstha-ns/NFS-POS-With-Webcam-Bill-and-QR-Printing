// Area 3: inventory movements / low-stock / counts / damaged, credit
// limits / ledger / overdue / report, held carts, advanced sales filters.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { effectiveThreshold, lowStockRows, reorderSuggestion, countDiscrepancy } = require('../src/lib/stockMovements');
const { creditLimitBreach, buildLedger, allocateDueInvoices } = require('../src/lib/credit');
const { normalizeHeldItems, holdExpiry, isExpired } = require('../src/lib/heldCarts');

const PW = 'correct-horse-battery';

test('pure helpers: thresholds, reorder, credit limit, ledger, holds', () => {
  assert.equal(effectiveThreshold({ lowStockThreshold: 2 }, { lowStockAlert: 5 }), 2);
  assert.equal(effectiveThreshold({}, { lowStockAlert: 5 }), 5);
  assert.equal(effectiveThreshold({ lowStockThreshold: 2 }, { lowStockAlert: 5 }, { lowStockThreshold: 1 }), 1);
  const rows = lowStockRows(
    [{ id: 1, name: 'Shirt', barcode: 'B1', stock: 10, lowStockThreshold: null, variants: [{ id: 9, size: 'L', stock: 1, lowStockThreshold: 2 }] }],
    { lowStockAlert: 5 }
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].variantId, 9);
  const sug = reorderSuggestion({ stock: 3, reorderPoint: 5, soldInWindow: 60, windowDays: 30, coverDays: 14 });
  assert.equal(sug.needsReorder, true);
  assert.ok(sug.suggestedQty >= 25);
  assert.equal(countDiscrepancy({ expectedStock: 10, countedStock: 8 }), -2);
  assert.equal(countDiscrepancy({ expectedStock: 10, countedStock: null }), null);

  assert.equal(creditLimitBreach({ creditLimit: null }, 0, 99999), null);
  assert.ok(creditLimitBreach({ creditLimit: 1000 }, 900, 1100));
  assert.equal(creditLimitBreach({ creditLimit: 1000 }, 1200, 1100), null, 'paying down while over limit is allowed');

  const { events, computedBalance } = buildLedger({
    invoices: [{ id: 1, invoiceNumber: 'INV-1', totalAmount: 500, dueAmount: 500, status: 'COMPLETED', createdAt: '2026-01-01' }],
    duePayments: [{ amount: 200, createdAt: '2026-01-02' }],
    returns: [{ invoiceId: 1, totalRefund: 50, refundMethod: 'DUE_ADJUST', createdAt: '2026-01-03', invoice: { invoiceNumber: 'INV-1' } }],
    adjustments: [{ amount: -50, reason: 'write-off', createdAt: '2026-01-04' }],
  });
  assert.equal(computedBalance, 200);
  assert.deepEqual(events.map((e) => e.runningBalance), [500, 300, 250, 200]);

  const alloc = allocateDueInvoices(
    [{ id: 1, invoiceNumber: 'A', customerId: 1, dueAmount: 100, dueDate: '2020-01-01', createdAt: '2019-12-01' }],
    100, new Date('2020-02-01')
  );
  assert.equal(alloc[0].overdue, true);
  assert.equal(alloc[0].overdueDays, 31);

  assert.throws(() => normalizeHeldItems([]), /at least one/);
  assert.equal(normalizeHeldItems([{ productId: 1, quantity: 2 }])[0].quantity, 2);
  assert.ok(holdExpiry(1) > new Date());
  assert.equal(isExpired({ status: 'HELD', expiresAt: new Date(Date.now() - 1000) }), true);
});

test('inventory + credit + sales flow', async () => {
  const srv = await startServer(4291);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const s = await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    assert.equal(s.status, 201, JSON.stringify(s.data));

    // Product with variants + opening movements.
    const created = await admin.post('/api/products', {
      barcode: '2222222222222', name: 'Hoodie', purchasePrice: 500, sellingPrice: 1000,
      reorderPoint: 4, lowStockThreshold: 3,
      variants: [{ size: 'M', stock: 6 }, { size: 'L', stock: 2 }],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const pid = created.data.id;
    const [mVar, lVar] = created.data.variants;
    let mv = await admin.get(`/api/products/movements?productId=${pid}`);
    assert.equal(mv.status, 200, JSON.stringify(mv.data));
    assert.equal(mv.data.total, 2, 'one OPENING movement per variant');
    assert.ok(mv.data.movements.every((m) => m.type === 'OPENING' && m.userName === 'Owner'));

    // Low stock: L variant (2 <= shop 5) flagged; threshold override works.
    let low = await admin.get('/api/products/low-stock');
    assert.ok(low.data.rows.some((r) => r.variantId === lVar.id), JSON.stringify(low.data.rows));
    const thr = await admin.put(`/api/products/${pid}/low-stock-threshold`, { threshold: 1, variantId: lVar.id });
    assert.equal(thr.status, 200, JSON.stringify(thr.data));
    low = await admin.get('/api/products/low-stock');
    assert.ok(!low.data.rows.some((r) => r.variantId === lVar.id), 'variant threshold 1 clears L=2');

    // Customer with credit limit 1500, due in 7 days.
    const cust = await admin.post('/api/customers', {
      name: 'Ram', phone: '9800000001', creditLimit: 1500, creditDueDays: 7,
    });
    assert.equal(cust.status, 201, JSON.stringify(cust.data));
    assert.equal(cust.data.creditLimit, 1500);

    // Credit sale 1000 due (pay 0 of 1000? amountPaid 0, tender cash shortfall -> due).
    const sale1 = await admin.post('/api/invoices', {
      items: [{ productId: pid, variantId: mVar.id, quantity: 1 }],
      customerName: 'Ram', customerPhone: '9800000001', amountPaid: 0,
    });
    assert.equal(sale1.status, 201, JSON.stringify(sale1.data));
    assert.equal(sale1.data.dueAmount, 1000);
    assert.ok(sale1.data.dueDate, 'due date set');
    const dueInDays = (new Date(sale1.data.dueDate) - Date.now()) / 86400000;
    assert.ok(dueInDays > 6 && dueInDays < 8, `due ~7d, got ${dueInDays}`);

    // Second credit sale would exceed limit (1000+1000 > 1500) -> 409.
    const sale2 = await admin.post('/api/invoices', {
      items: [{ productId: pid, variantId: mVar.id, quantity: 1 }],
      customerName: 'Ram', customerPhone: '9800000001', amountPaid: 0,
    });
    assert.equal(sale2.status, 409, JSON.stringify(sale2.data));
    assert.match(sale2.data.error, /Credit limit exceeded/);

    // Partial repayment (CREDIT-002) then sale fits again.
    const pay = await admin.post(`/api/customers/${cust.data.id}/udharo-payment`, { amount: 600, method: 'ESEWA' });
    assert.equal(pay.status, 200, JSON.stringify(pay.data));
    assert.equal(pay.data.remainingDue, 400);
    const sale3 = await admin.post('/api/invoices', {
      items: [{ productId: pid, variantId: mVar.id, quantity: 1 }],
      customerName: 'Ram', customerPhone: '9800000001', amountPaid: 0, dueDate: '2020-01-01',
    });
    assert.equal(sale3.status, 201, JSON.stringify(sale3.data));

    // Overdue list contains the backdated bill.
    const overdue = await admin.get('/api/customers/overdue');
    assert.equal(overdue.status, 200, JSON.stringify(overdue.data));
    assert.ok(overdue.data.overdue.some((r) => r.invoiceNumber === sale3.data.invoiceNumber));

    // Ledger running balance reconciles with totalDue (400 + 1000 = 1400).
    const ledger = await admin.get(`/api/customers/${cust.data.id}/ledger`);
    assert.equal(ledger.status, 200, JSON.stringify(ledger.data));
    assert.equal(ledger.data.computedBalance, 1400);
    assert.equal(ledger.data.reconciles, true);
    assert.ok(ledger.data.events.some((e) => e.type === 'REPAYMENT' && e.by === 'Owner'));

    // Admin adjustment (write-off 400) shows in ledger.
    const adj = await admin.post(`/api/customers/${cust.data.id}/credit-adjustment`, { amount: -400, reason: 'Old balance written off' });
    assert.equal(adj.status, 201, JSON.stringify(adj.data));
    assert.equal(adj.data.customer.totalDue, 1000);

    // Credit report.
    const report = await admin.get('/api/customers/credit-report');
    assert.equal(report.status, 200, JSON.stringify(report.data));
    assert.equal(report.data.outstanding, 1000);
    assert.ok(report.data.totalOverdue > 0);
    assert.equal(report.data.period.repaid, 600);

    // Sale movements recorded with previous/new + invoice reference.
    mv = await admin.get(`/api/products/movements?productId=${pid}&type=SALE`);
    assert.equal(mv.data.total, 2);
    assert.ok(mv.data.movements.every((m) => m.referenceLabel && m.quantityDelta === -1));

    // Damaged stock: mark 1 of L, restore it, mark+writeoff.
    const dmg = await admin.post(`/api/products/${pid}/damage`, { action: 'mark', quantity: 1, variantId: lVar.id, reason: 'Torn stitching' });
    assert.equal(dmg.status, 200, JSON.stringify(dmg.data));
    assert.equal(dmg.data.damagedStock, 1);
    assert.equal(dmg.data.variant.stock, 1);
    const dmgList = await admin.get('/api/products/damaged');
    assert.equal(dmgList.data.totalUnits, 1);
    const restore = await admin.post(`/api/products/${pid}/damage`, { action: 'restore', quantity: 1, variantId: lVar.id });
    assert.equal(restore.data.damagedStock, 0);
    await admin.post(`/api/products/${pid}/damage`, { action: 'mark', quantity: 1, variantId: lVar.id, reason: 'Stained' });
    const writeoff = await admin.post(`/api/products/${pid}/damage`, { action: 'writeoff', quantity: 1, variantId: lVar.id, reason: 'Unsellable' });
    assert.equal(writeoff.data.damagedStock, 0);
    const overDmg = await admin.post(`/api/products/${pid}/damage`, { action: 'mark', quantity: 99, variantId: lVar.id, reason: 'x' });
    assert.equal(overDmg.status, 409);

    // Physical count: M expected 4 (6-2 sold), count 3 -> discrepancy -1 applied.
    const count = await admin.post('/api/products/stock-counts', { name: 'Monthly count', productIds: [pid] });
    assert.equal(count.status, 201, JSON.stringify(count.data));
    const mLine = count.data.lines.find((l) => l.variantId === mVar.id);
    assert.equal(mLine.expectedStock, 4);
    const put = await admin.put(`/api/products/stock-counts/${count.data.id}/lines`, {
      lines: [{ lineId: mLine.id, countedStock: 3 }],
    });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    assert.equal(put.data.lines.find((l) => l.id === mLine.id).discrepancy, -1);
    const done = await admin.post(`/api/products/stock-counts/${count.data.id}/complete`, {});
    assert.equal(done.status, 200, JSON.stringify(done.data));
    assert.equal(done.data.status, 'COMPLETED');
    assert.equal(done.data.adjustedLines, 1);
    const prodAfter = await admin.get('/api/products?q=Hoodie');
    assert.equal(prodAfter.data[0].variants.find((v) => v.id === mVar.id).stock, 3);
    mv = await admin.get(`/api/products/movements?productId=${pid}&type=COUNT_ADJUST`);
    assert.equal(mv.data.total, 1);

    // Reorder suggestions: sold 2 in window, stock now 3+1=4, reorderPoint 4.
    const reorder = await admin.get('/api/products/reorder-suggestions');
    assert.equal(reorder.status, 200, JSON.stringify(reorder.data));
    assert.ok(reorder.data.suggestions.some((r) => r.productId === pid && r.suggestedQty > 0));

    // Held carts: two named holds, resume one (claim), second resume 409, discard other.
    const hold1 = await admin.post('/api/invoices/held-carts', {
      name: 'Ram ko bill', customerName: 'Ram', customerPhone: '9800000001',
      items: [{ productId: pid, variantId: mVar.id, quantity: 1, name: 'Hoodie' }],
    });
    assert.equal(hold1.status, 201, JSON.stringify(hold1.data));
    assert.equal(hold1.data.estimatedTotal, 1000);
    const hold2 = await admin.post('/api/invoices/held-carts', {
      name: 'Walk-in', items: [{ productId: pid, variantId: lVar.id, quantity: 1 }],
    });
    assert.equal(hold2.status, 201);
    const holds = await admin.get('/api/invoices/held-carts');
    assert.equal(holds.data.count, 2);
    const resumed = await admin.post(`/api/invoices/held-carts/${hold1.data.id}/resume`, {});
    assert.equal(resumed.status, 200, JSON.stringify(resumed.data));
    assert.equal(resumed.data.allAvailable, true);
    assert.equal(resumed.data.items[0].price, 1000);
    const again = await admin.post(`/api/invoices/held-carts/${hold1.data.id}/resume`, {});
    assert.equal(again.status, 409);
    const discarded = await admin.del(`/api/invoices/held-carts/${hold2.data.id}`);
    assert.equal(discarded.data.status, 'DISCARDED');
    assert.equal((await admin.get('/api/invoices/held-carts')).data.count, 0);

    // Advanced sales filters.
    const byCashier = await admin.get('/api/invoices?cashier=Owner&withTotals=1');
    assert.equal(byCashier.data.total, 2);
    assert.equal(byCashier.data.totals.totalAmount, 2000);
    const byProduct = await admin.get('/api/invoices?product=Hoodie');
    assert.equal(byProduct.data.length, 2);
    const byCustomer = await admin.get('/api/invoices?customer=Ram&dueOnly=1');
    assert.equal(byCustomer.data.length, 2);
    const byPayment = await admin.get('/api/invoices?payment=CARD');
    assert.equal(byPayment.data.length, 0);
    const byInvoice = await admin.get(`/api/invoices?invoice=${encodeURIComponent(sale1.data.invoiceNumber)}`);
    assert.equal(byInvoice.data.length, 1);
    const byDate = await admin.get('/api/invoices?from=2999-01-01');
    assert.equal(byDate.data.length, 0);
  } finally {
    srv.stop();
  }
});
