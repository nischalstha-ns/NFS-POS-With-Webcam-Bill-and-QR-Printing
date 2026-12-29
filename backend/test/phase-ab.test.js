// Phase A+B backend: expenses, supplier payable book, udharo book,
// day-end/shifts, dead stock, exchange validity, customer edit/history,
// advanced-features flag. One shop, sequential story.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';
const CASHIER_PW = 'cashier-pass-1';
const dayStr = (offsetDays) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('phase A+B: expenses, payables, udharo, day-end, dead stock, exchange validity', async () => {
  const srv = await startServer(4311);
  const Database = require('better-sqlite3');
  const backdate = (sql, ...args) => {
    const db = new Database(srv.dbPath);
    try { db.prepare(sql).run(...args); } finally { db.close(); }
  };
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const settings = await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    assert.equal(settings.status, 201, JSON.stringify(settings.data));
    // Defaults: 7-day exchange validity, advanced features hidden.
    assert.equal(settings.data.exchangeValidityDays, 7);
    assert.equal(settings.data.advancedFeaturesEnabled, false);
    await admin.put('/api/settings', { esewaEnabled: true, fonepayEnabled: true, qrEnabled: true, confirmPassword: PW });

    const mkCashier = await admin.post('/api/auth/users', {
      name: 'Cash', email: 'c@example.com', password: CASHIER_PW, role: 'cashier',
      permissions: ['customers', 'returns'], confirmPassword: PW,
    });
    assert.equal(mkCashier.status, 201, JSON.stringify(mkCashier.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: CASHIER_PW });

    const mk = async (barcode, name, cost, price, stock = 20) => {
      const r = await admin.post('/api/products', { barcode, name, purchasePrice: cost, sellingPrice: price, stock });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const shirt = await mk('2000000000001', 'Shirt', 500, 1000);
    const jacket = await mk('2000000000002', 'Jacket', 750, 1500);
    const cap = await mk('2000000000003', 'Cap', 300, 600);

    // ---------- 1. Expenses ----------
    const rent = await admin.post('/api/expenses', { category: 'bhada', amount: 15000, note: 'Shop rent', date: dayStr(-10) });
    assert.equal(rent.status, 201, JSON.stringify(rent.data));
    assert.equal(rent.data.category, 'rent', 'Nepali alias normalised');
    assert.equal(rent.data.createdByName, 'Owner');

    const tea = await cashier.post('/api/expenses', { category: 'chiya', amount: 200, note: 'Staff tea' });
    assert.equal(tea.status, 201, JSON.stringify(tea.data));
    assert.equal(tea.data.category, 'tea');
    // Cashier: backdated entry refused, edit/delete refused, list = today only.
    assert.equal((await cashier.post('/api/expenses', { category: 'tea', amount: 50, date: dayStr(-1) })).status, 403);
    assert.equal((await cashier.patch(`/api/expenses/${tea.data.id}`, { amount: 999 })).status, 403);
    assert.equal((await cashier.del(`/api/expenses/${tea.data.id}`)).status, 403);
    const cashierList = await cashier.get('/api/expenses');
    assert.equal(cashierList.data.count, 1);
    assert.equal(cashierList.data.total, 200);
    // Invalid category / amount.
    assert.equal((await admin.post('/api/expenses', { category: 'party', amount: 10 })).status, 400);
    assert.equal((await admin.post('/api/expenses', { category: 'tea', amount: 0 })).status, 400);
    // Admin edits the tea expense; summary by category/day.
    const teaEdit = await admin.patch(`/api/expenses/${tea.data.id}`, { amount: 250 });
    assert.equal(teaEdit.data.amount, 250);
    const summary = await admin.get(`/api/expenses/summary?from=${dayStr(-30)}&to=${dayStr(0)}`);
    assert.equal(summary.data.total, 15250);
    assert.equal(summary.data.byCategory.find((c) => c.category === 'rent').total, 15000);
    assert.equal(summary.data.byCategory.find((c) => c.category === 'tea').total, 250);
    assert.equal(summary.data.byDay.length, 2);
    const cats = await admin.get('/api/expenses/categories');
    assert.deepEqual(cats.data.map((c) => c.key), ['rent', 'tea', 'transport', 'electricity', 'salary', 'packaging', 'other']);

    // ---------- 2. Supplier payable book ----------
    const supplier = (await admin.post('/api/purchasing/suppliers', { name: 'Himal Traders', phone: '9811111111' })).data;
    const po1 = await admin.post('/api/purchasing/orders', {
      supplierId: supplier.id,
      items: [{ productId: shirt.id, quantity: 10, unitCost: 400 }],
      paidAmount: 1000,
    });
    assert.equal(po1.status, 201, JSON.stringify(po1.data));
    assert.equal(po1.data.totalCost, 4000);
    assert.equal(po1.data.paidAmount, 1000);
    assert.equal(po1.data.dueAmount, 3000);

    let payables = await admin.get('/api/purchasing/suppliers/payables');
    let row = payables.data.suppliers.find((s) => s.id === supplier.id);
    assert.equal(row.totalPurchases, 4000);
    assert.equal(row.totalPaid, 1000);
    assert.equal(row.payable, 3000);
    assert.equal(payables.data.totalPayable, 3000);
    // Cashier without purchasing permission cannot see the book.
    assert.equal((await cashier.get('/api/purchasing/suppliers/payables')).status, 403);

    const pay1 = await admin.post(`/api/purchasing/suppliers/${supplier.id}/payments`, { amount: 2000, method: 'ESEWA', note: 'Part payment' });
    assert.equal(pay1.status, 201, JSON.stringify(pay1.data));
    assert.equal(pay1.data.payable, 1000);
    // Overpay -> advance.
    const pay2 = await admin.post(`/api/purchasing/suppliers/${supplier.id}/payments`, { amount: 1500, method: 'CASH' });
    assert.equal(pay2.data.payable, -500);
    assert.equal(pay2.data.advanceAmount, 500);
    const history = await admin.get(`/api/purchasing/suppliers/${supplier.id}/payments`);
    assert.equal(history.data.totalPaid, 4500);
    assert.ok(history.data.count >= 3);
    // New order consumes the advance: due and book agree again.
    const po2 = await admin.post('/api/purchasing/orders', {
      supplierId: supplier.id,
      items: [{ productId: cap.id, quantity: 5, unitCost: 400 }],
    });
    assert.equal(po2.data.totalCost, 2000);
    assert.equal(po2.data.paidAmount, 500, 'advance applied to new order');
    assert.equal(po2.data.dueAmount, 1500);
    payables = await admin.get('/api/purchasing/suppliers/payables?onlyDue=1');
    row = payables.data.suppliers.find((s) => s.id === supplier.id);
    assert.equal(row.payable, 1500);
    assert.equal(row.unpaidOrders, 1);
    const onePayable = await admin.get(`/api/purchasing/suppliers/${supplier.id}/payable`);
    assert.equal(onePayable.data.unpaidOrdersList.length, 1);
    assert.equal(onePayable.data.unpaidOrdersList[0].dueAmount, 1500);

    // ---------- 3. Udharo book ----------
    const sell = async (items, extra = {}) => {
      const r = await admin.post('/api/invoices', { items, amountPaid: 100000, ...extra });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    // Sita: shirt 1000, pays 400 -> 600 due (today).
    await sell([{ productId: shirt.id, quantity: 1 }], { customerName: 'Sita', customerPhone: '9800000000', amountPaid: 400 });
    // Ram: jacket 1500, pays 0 -> 1500 due, backdated 40 days (older).
    const ramSale = await sell([{ productId: jacket.id, quantity: 1 }], { customerName: 'Ram', customerPhone: '9800000001', amountPaid: 0 });
    backdate("UPDATE Invoice SET createdAt = datetime('now', '-40 days') WHERE id = ?", ramSale.id);

    const book = await admin.get('/api/customers/udharo');
    assert.equal(book.data.count, 2);
    assert.equal(book.data.totalDue, 2100);
    assert.equal(book.data.customers[0].name, 'Ram', 'oldest due first');
    assert.equal(book.data.customers[0].agingBucket, '31-60');
    assert.equal(book.data.customers[0].phone, '9800000001');
    assert.ok(book.data.customers[0].oldestDueDate);
    assert.equal(book.data.bucketTotals['31-60'], 1500);
    assert.equal(book.data.bucketTotals['0-7'], 600);

    const sita = book.data.customers.find((c) => c.name === 'Sita');
    const settled = await cashier.post(`/api/customers/${sita.id}/udharo-payment`, { amount: 600, method: 'ESEWA', note: 'Paid in full' });
    assert.equal(settled.status, 200, JSON.stringify(settled.data));
    assert.equal(settled.data.paidAmount, 600);
    assert.equal(settled.data.remainingDue, 0);
    assert.equal(settled.data.payment.method, 'ESEWA');
    // Overpayment is capped at the balance, never negative.
    const ram = book.data.customers.find((c) => c.name === 'Ram');
    const over = await admin.post(`/api/customers/${ram.id}/udharo-payment`, { amount: 9999, method: 'CASH' });
    assert.equal(over.data.paidAmount, 1500);
    assert.equal(over.data.remainingDue, 0);
    assert.equal((await admin.get('/api/customers/udharo')).data.count, 0);

    // ---------- 7. Customer edit + history ----------
    const edited = await admin.patch(`/api/customers/${sita.id}`, { name: 'Sita Sharma', address: 'Tokha, Kathmandu' });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    assert.equal(edited.data.name, 'Sita Sharma');
    assert.equal(edited.data.address, 'Tokha, Kathmandu');
    assert.equal((await admin.patch(`/api/customers/${sita.id}`, { phone: '9800000001' })).status, 409, 'phone clash');
    const custHistory = await admin.get(`/api/customers/${sita.id}/history`);
    assert.equal(custHistory.data.totals.invoiceCount, 1);
    assert.equal(custHistory.data.invoices[0].items.length, 1);
    assert.equal(custHistory.data.totals.duePaidTotal, 600);
    assert.equal(custHistory.data.duePayments.length, 1);
    assert.equal(custHistory.data.totals.returnCount, 0);

    // ---------- 4. Day-end / shifts ----------
    const opened = await admin.post('/api/shifts/open', { openingCash: 5000 });
    assert.equal(opened.status, 201, JSON.stringify(opened.data));
    assert.equal(opened.data.openingCash, 5000);
    // Split sale: eSewa 600 + cash 400.
    await sell([{ productId: shirt.id, quantity: 1 }], {
      payments: [{ method: 'ESEWA', amount: 600 }, { method: 'CASH', amount: 400 }],
    });
    // Kharcha paid from the drawer during the shift.
    const drawerTea = await admin.post('/api/expenses', { category: 'tea', amount: 100, note: 'Chiya', paidFromDrawer: true });
    assert.equal(drawerTea.data.shiftId, opened.data.id);
    assert.equal(drawerTea.data.paidFromDrawer, true);

    const current = await admin.get('/api/shifts/current');
    assert.equal(current.data.paymentBreakdown.ESEWA, 600);
    assert.equal(current.data.paymentBreakdown.CASH, 400);
    assert.equal(current.data.paymentBreakdown.FONEPAY, 0);
    assert.equal(current.data.splitCash, 400);
    assert.equal(current.data.expenseTotal, 100);
    assert.equal(current.data.expectedCash, 5000 + 400 - 100, 'drawer expense out via movement, not double-counted');

    const closed = await admin.post('/api/shifts/close', { countedCash: 5250, note: 'Day end' });
    assert.equal(closed.status, 200, JSON.stringify(closed.data));
    assert.equal(closed.data.countedCash, 5250);
    assert.equal(closed.data.expectedCash, 5300);
    assert.equal(closed.data.difference, -50);
    assert.equal(closed.data.variance, -50);

    const day = await admin.get('/api/shifts/day-summary');
    assert.equal(day.status, 200, JSON.stringify(day.data).slice(0, 300));
    assert.equal(day.data.expenseTotal, 350, 'tea 250 + drawer tea 100; backdated rent excluded');
    assert.equal(day.data.expenseByCategory.tea, 350);
    assert.equal(day.data.difference, -50);
    assert.equal(day.data.totals.expenses, 350);
    assert.equal(day.data.totals.netProfit, Math.round((day.data.totals.grossProfit - 350) * 100) / 100);
    assert.equal(day.data.dueCollected, 2100);
    assert.ok(day.data.paymentBreakdown.CASH >= 400);
    const shiftHistory = await admin.get('/api/shifts');
    assert.equal(shiftHistory.data[0].difference, -50);

    // Profit report deducts expenses, grossProfit meaning unchanged.
    const overview = await admin.get(`/api/reports/overview?from=${dayStr(0)}&to=${dayStr(0)}`);
    assert.equal(overview.data.totals.expenses, 350);
    assert.equal(overview.data.totals.expenseTotal, 350);
    assert.equal(overview.data.totals.netProfit, Math.round((overview.data.totals.grossProfit - 350) * 100) / 100);
    assert.equal(overview.data.daily[0].expenses, 350);

    // ---------- 5. Dead stock ----------
    const oldSaree = await mk('2000000000010', 'Old Saree', 300, 800, 5);
    backdate("UPDATE Product SET createdAt = datetime('now', '-100 days') WHERE id = ?", oldSaree.id);
    const slowKurta = await mk('2000000000011', 'Slow Kurta', 400, 900, 4);
    const kurtaSale = await sell([{ productId: slowKurta.id, quantity: 1 }], { amountPaid: 900 });
    backdate("UPDATE Invoice SET createdAt = datetime('now', '-70 days') WHERE id = ?", kurtaSale.id);
    backdate("UPDATE Product SET createdAt = datetime('now', '-70 days') WHERE id = ?", slowKurta.id);
    // Variant dead stock (inserted directly): Size L, 200 days, never sold.
    const variantProduct = await mk('2000000000012', 'Variant Blouse', 100, 500, 0);
    {
      const db = new Database(srv.dbPath);
      db.prepare(`INSERT INTO ProductVariant (productId, size, color, stock, createdAt, updatedAt)
                  VALUES (?, 'L', 'Red', 3, datetime('now', '-200 days'), CURRENT_TIMESTAMP)`).run(variantProduct.id);
      db.prepare('UPDATE Product SET stock = 3 WHERE id = ?').run(variantProduct.id);
      db.close();
    }
    assert.equal((await cashier.get('/api/reports/dead-stock?days=60')).status, 403, 'reports permission required');
    const dead60 = await admin.get('/api/reports/dead-stock?days=60');
    assert.equal(dead60.status, 200, JSON.stringify(dead60.data).slice(0, 300));
    const byName = Object.fromEntries(dead60.data.items.map((i) => [i.name, i]));
    assert.equal(byName['Old Saree'].neverSold, true);
    assert.equal(byName['Old Saree'].stockValue, 1500);
    assert.equal(byName['Old Saree'].suggestedDiscountPct, 30);
    assert.equal(byName['Old Saree'].suggestedPrice, 560);
    assert.equal(byName['Slow Kurta'].suggestedDiscountPct, 20);
    assert.equal(byName['Slow Kurta'].neverSold, false);
    assert.ok(byName['Slow Kurta'].lastSaleDate);
    assert.equal(byName['Variant Blouse'].variantLabel, 'Size L · Red');
    assert.equal(byName['Variant Blouse'].suggestedDiscountPct, 50);
    assert.equal(byName['Variant Blouse'].stockValue, 300);
    assert.ok(!byName.Shirt, 'recently sold product is not dead stock');
    const values = dead60.data.items.map((i) => i.stockValue);
    assert.deepEqual(values, [...values].sort((a, b) => b - a), 'sorted by locked value desc');
    const dead90 = await admin.get('/api/reports/dead-stock?days=90');
    assert.ok(dead90.data.items.some((i) => i.name === 'Old Saree'));
    assert.ok(!dead90.data.items.some((i) => i.name === 'Slow Kurta'), '70-day item excluded at 90');

    // ---------- 6. Exchange validity ----------
    const orig = await sell([{ productId: shirt.id, quantity: 1 }], { amountPaid: 1000 });
    backdate("UPDATE Invoice SET createdAt = datetime('now', '-10 days') WHERE id = ?", orig.id);
    const exchangeBody = {
      items: [{ productId: jacket.id, quantity: 1 }],
      returns: [{ invoiceId: orig.id, items: [{ invoiceItemId: orig.items[0].id, quantity: 1 }] }],
      amountPaid: 500,
    };
    const blocked = await admin.post('/api/invoices', { ...exchangeBody, confirmPassword: PW });
    assert.equal(blocked.status, 400, JSON.stringify(blocked.data));
    assert.equal(blocked.data.code, 'EXCHANGE_VALIDITY_EXPIRED');
    // Cashier override flag does not bypass.
    const cashierBlocked = await cashier.post('/api/invoices', { ...exchangeBody, exchangeOverride: true, confirmPassword: CASHIER_PW });
    assert.equal(cashierBlocked.status, 400);
    assert.equal(cashierBlocked.data.code, 'EXCHANGE_VALIDITY_EXPIRED');
    // Admin override works.
    const overridden = await admin.post('/api/invoices', { ...exchangeBody, exchangeOverride: true, confirmPassword: PW });
    assert.equal(overridden.status, 201, JSON.stringify(overridden.data));
    assert.equal(overridden.data.returnValue, 1000);

    // Standalone return: same rule.
    const capSale = await sell([{ productId: cap.id, quantity: 1 }], { customerName: 'Sita Sharma', customerPhone: '9800000000', amountPaid: 600 });
    backdate("UPDATE Invoice SET createdAt = datetime('now', '-10 days') WHERE id = ?", capSale.id);
    const retBody = { invoiceId: capSale.id, items: [{ invoiceItemId: capSale.items[0].id, quantity: 1 }], refundMethod: 'CASH', confirmPassword: PW };
    const retBlocked = await admin.post('/api/returns', retBody);
    assert.equal(retBlocked.status, 400);
    assert.equal(retBlocked.data.code, 'EXCHANGE_VALIDITY_EXPIRED');
    const retOk = await admin.post('/api/returns', { ...retBody, exchangeOverride: true });
    assert.equal(retOk.status, 201, JSON.stringify(retOk.data));
    const historyAfterReturn = await admin.get(`/api/customers/${sita.id}/history`);
    assert.equal(historyAfterReturn.data.totals.returnCount, 1);
    assert.equal(historyAfterReturn.data.totals.totalRefunded, 600);

    // Validity 0 = unlimited; advanced flag admin-only.
    assert.equal((await cashier.put('/api/settings', { advancedFeaturesEnabled: true, confirmPassword: CASHIER_PW })).status, 403);
    const unlimited = await admin.put('/api/settings', { exchangeValidityDays: 0, advancedFeaturesEnabled: true, confirmPassword: PW });
    assert.equal(unlimited.data.exchangeValidityDays, 0);
    assert.equal(unlimited.data.advancedFeaturesEnabled, true);
    const capSale2 = await sell([{ productId: cap.id, quantity: 1 }], { amountPaid: 600 });
    backdate("UPDATE Invoice SET createdAt = datetime('now', '-365 days') WHERE id = ?", capSale2.id);
    const retUnlimited = await admin.post('/api/returns', {
      invoiceId: capSale2.id, items: [{ invoiceItemId: capSale2.items[0].id, quantity: 1 }],
      refundMethod: 'CASH', confirmPassword: PW,
    });
    assert.equal(retUnlimited.status, 201, JSON.stringify(retUnlimited.data));
    const settingsNow = await admin.get('/api/settings');
    assert.equal(settingsNow.data.advancedFeaturesEnabled, true);
    assert.equal(settingsNow.data.exchangeValidityDays, 0);
  } finally {
    srv.stop();
  }
});
