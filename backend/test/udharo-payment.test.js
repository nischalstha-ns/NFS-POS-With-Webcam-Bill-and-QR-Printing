// Explicit UDHARO payment method at POS checkout: full/partial credit
// sales record paymentMethod='UDHARO', paid-now money is an InvoicePayment
// row under its real tender (udharoPaidMethod, default CASH), and the due
// portion is excluded from day-end / shift / reconciliation collected
// totals. Historical methods (implicit cash due, cash change, non-cash
// paid-in-full) are unchanged. One shop, sequential story, exact totals.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { TENDER_METHODS, CHECKOUT_PAYMENT_METHODS, paymentMethodLabel } = require('../src/lib/nepalPayments');

const PW = 'correct-horse-battery';

test('udharo contract: checkout-only method, not a tender', () => {
  assert.deepEqual(TENDER_METHODS, ['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR']);
  assert.deepEqual(CHECKOUT_PAYMENT_METHODS, ['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR', 'UDHARO']);
  assert.equal(paymentMethodLabel('UDHARO'), 'Udharo');
});

test('explicit udharo: full, partial, guards, day-end excludes due', async () => {
  const srv = await startServer(4321);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const settings = await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    assert.equal(settings.status, 201, JSON.stringify(settings.data));
    // eSewa enabled for the partial-paid-by-eSewa case; FonePay stays off.
    await admin.put('/api/settings', { esewaEnabled: true, confirmPassword: PW });

    const shirt = (await admin.post('/api/products', {
      barcode: '3000000000001', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 50,
    })).data;
    const item = [{ productId: shirt.id, quantity: 1 }];
    const sell = (extra) => admin.post('/api/invoices', { items: item, ...extra });

    // Open the shift first so every bill below lands in its drawer totals.
    const opened = await admin.post('/api/shifts/open', { openingCash: 5000 });
    assert.equal(opened.status, 201, JSON.stringify(opened.data));

    // --- Guards: no customer, in every shape, is a clear 400. ---
    for (const extra of [
      { paymentMethod: 'UDHARO' },
      { paymentMethod: 'UDHARO', customerName: 'No Phone' },
      { paymentMethod: 'UDHARO', customerPhone: '9899999999' }, // unknown phone, no name
    ]) {
      const r = await sell(extra);
      assert.equal(r.status, 400, JSON.stringify(r.data));
      assert.equal(r.data.code, 'UDHARO_CUSTOMER_REQUIRED');
    }
    // Split allocations cannot be udharo, and udharo cannot ride a split.
    assert.equal((await sell({
      customerName: 'Sita', customerPhone: '9800000000',
      payments: [{ method: 'UDHARO', amount: 1000 }],
    })).status, 400);
    const splitConflict = await sell({
      customerName: 'Sita', customerPhone: '9800000000', paymentMethod: 'UDHARO',
      payments: [{ method: 'CASH', amount: 400 }],
    });
    assert.equal(splitConflict.status, 400, JSON.stringify(splitConflict.data));
    assert.equal(splitConflict.data.code, 'UDHARO_SPLIT_CONFLICT');

    // --- Full udharo: 0 paid, due = total, no payment rows. ---
    const full = await sell({ customerName: 'Sita', customerPhone: '9800000000', paymentMethod: 'UDHARO' });
    assert.equal(full.status, 201, JSON.stringify(full.data));
    assert.equal(full.data.paymentMethod, 'UDHARO');
    assert.equal(full.data.totalAmount, 1000);
    assert.equal(full.data.amountPaid, 0);
    assert.equal(full.data.dueAmount, 1000);
    assert.equal(full.data.changeDue, 0);
    assert.deepEqual(full.data.payments, []);
    assert.ok(full.data.dueDate, 'due date set');
    const dueInDays = (new Date(full.data.dueDate) - Date.now()) / 86400000;
    assert.ok(dueInDays > 29 && dueInDays < 31, `due ~30d, got ${dueInDays}`);

    // Customer totalDue up; udharo book includes her.
    let book = await admin.get('/api/customers/udharo');
    assert.equal(book.data.count, 1);
    assert.equal(book.data.customers[0].name, 'Sita');
    assert.equal(book.data.customers[0].totalDue, 1000);
    assert.equal(book.data.totalDue, 1000);

    // --- Partial udharo, paid-now tender defaults to CASH: 400/1000. ---
    const partial = await sell({
      customerName: 'Ram', customerPhone: '9800000001', paymentMethod: 'UDHARO', amountPaid: 400,
    });
    assert.equal(partial.status, 201, JSON.stringify(partial.data));
    assert.equal(partial.data.paymentMethod, 'UDHARO');
    assert.equal(partial.data.amountPaid, 400);
    assert.equal(partial.data.dueAmount, 600);
    assert.deepEqual(partial.data.payments.map((p) => [p.method, p.amount]), [['CASH', 400]]);

    // --- Partial udharo paid now by eSewa: row carries ESEWA. ---
    const partialEsewa = await sell({
      customerName: 'Gita', customerPhone: '9800000002', paymentMethod: 'UDHARO',
      amountPaid: 250, udharoPaidMethod: 'ESEWA',
    });
    assert.equal(partialEsewa.status, 201, JSON.stringify(partialEsewa.data));
    assert.equal(partialEsewa.data.dueAmount, 750);
    assert.deepEqual(partialEsewa.data.payments.map((p) => [p.method, p.amount]), [['ESEWA', 250]]);
    // Paid-now tender must be enabled like any Nepal method.
    const disabled = await sell({
      customerName: 'Gita', customerPhone: '9800000002', paymentMethod: 'UDHARO',
      amountPaid: 100, udharoPaidMethod: 'FONEPAY',
    });
    assert.equal(disabled.status, 400, JSON.stringify(disabled.data));
    assert.match(disabled.data.error, /FonePay is not enabled/);

    // --- Overpay is rejected, not clamped / not change. ---
    const over = await sell({
      customerName: 'Ram', customerPhone: '9800000001', paymentMethod: 'UDHARO', amountPaid: 1001,
    });
    assert.equal(over.status, 400, JSON.stringify(over.data));
    assert.equal(over.data.code, 'UDHARO_OVERPAYMENT');

    // --- Credit limit applies to explicit udharo (409). ---
    const hari = await admin.post('/api/customers', {
      name: 'Hari', phone: '9800000003', creditLimit: 1500,
    });
    assert.equal(hari.status, 201, JSON.stringify(hari.data));
    const hariSale = await sell({ customerName: 'Hari', customerPhone: '9800000003', paymentMethod: 'UDHARO' });
    assert.equal(hariSale.status, 201, JSON.stringify(hariSale.data));
    assert.equal(hariSale.data.dueAmount, 1000);
    const blocked = await sell({ customerName: 'Hari', customerPhone: '9800000003', paymentMethod: 'UDHARO' });
    assert.equal(blocked.status, 409, JSON.stringify(blocked.data));
    assert.equal(blocked.data.code, 'CREDIT_LIMIT_EXCEEDED');

    // --- Historical methods unchanged. ---
    // Implicit due: cash shortfall still records CASH, not UDHARO.
    const implicit = await sell({ customerName: 'Maya', customerPhone: '9800000004', amountPaid: 400 });
    assert.equal(implicit.status, 201, JSON.stringify(implicit.data));
    assert.equal(implicit.data.paymentMethod, 'CASH');
    assert.equal(implicit.data.dueAmount, 600);
    assert.deepEqual(implicit.data.payments.map((p) => [p.method, p.amount]), [['CASH', 400]]);
    // Cash over-tender still gives change.
    const cashFull = await sell({ amountPaid: 1200 });
    assert.equal(cashFull.data.paymentMethod, 'CASH');
    assert.equal(cashFull.data.amountPaid, 1000);
    assert.equal(cashFull.data.changeDue, 200);
    assert.equal(cashFull.data.dueAmount, 0);
    // Non-cash still paid in full regardless of amountPaid.
    const cardFull = await sell({ paymentMethod: 'CARD', amountPaid: 0 });
    assert.equal(cardFull.data.paymentMethod, 'CARD');
    assert.equal(cardFull.data.amountPaid, 1000);
    assert.equal(cardFull.data.dueAmount, 0);
    assert.deepEqual(cardFull.data.payments.map((p) => [p.method, p.amount]), [['CARD', 1000]]);

    // --- Udharo + clearing old due: amountPaid may cover goods + the
    // capped duePaid intent (goods first), but no more. ---
    const overWithDue = await sell({
      customerName: 'Sita', customerPhone: '9800000000', paymentMethod: 'UDHARO',
      amountPaid: 1600, duePaid: 500,
    });
    assert.equal(overWithDue.status, 400, JSON.stringify(overWithDue.data));
    assert.equal(overWithDue.data.code, 'UDHARO_OVERPAYMENT');
    const clearDue = await sell({
      customerName: 'Sita', customerPhone: '9800000000', paymentMethod: 'UDHARO',
      amountPaid: 1500, duePaid: 500,
    });
    assert.equal(clearDue.status, 201, JSON.stringify(clearDue.data));
    assert.equal(clearDue.data.paymentMethod, 'UDHARO');
    assert.equal(clearDue.data.amountPaid, 1000);
    assert.equal(clearDue.data.previousDuePaid, 500);
    assert.equal(clearDue.data.dueAmount, 0);
    assert.equal(clearDue.data.dueDate, null);
    assert.deepEqual(clearDue.data.payments.map((p) => [p.method, p.amount]), [['CASH', 1500]]);

    // --- Sales filter / analytics see UDHARO distinctly. ---
    const byUdharo = await admin.get('/api/invoices?payment=udharo&withTotals=1');
    assert.equal(byUdharo.data.total, 5, JSON.stringify(byUdharo.data).slice(0, 300));
    assert.ok(byUdharo.data.invoices.every((i) => i.paymentMethod === 'UDHARO'));
    assert.equal(byUdharo.data.totals.totalAmount, 5000);
    assert.equal(byUdharo.data.totals.amountPaid, 1650);
    assert.equal(byUdharo.data.totals.dueAmount, 3350);
    const analytics = await admin.get('/api/invoices/analytics');
    const mix = Object.fromEntries(analytics.data.paymentMethods.map((m) => [m.method, m]));
    assert.equal(mix.UDHARO.count, 5);
    assert.equal(mix.UDHARO.revenue, 5000);
    assert.equal(mix.CASH.count, 2);
    assert.equal(mix.CARD.count, 1);

    // --- Udharo book: everyone who still owes, exact total. ---
    book = await admin.get('/api/customers/udharo');
    assert.equal(book.data.count, 5);
    assert.equal(book.data.totalDue, 3450); // Sita 500 + Ram 600 + Gita 750 + Hari 1000 + Maya 600
    assert.equal(book.data.customers.find((c) => c.name === 'Sita').totalDue, 500);

    // --- Day-end / shift: due excluded, paid-now counted by its method.
    // Collected: CASH 400 (Ram) + 400 (Maya) + 1000 (walk-in) + 1500
    // (Sita goods+old due) = 3300; ESEWA 250; CARD 1000. Billed 8000,
    // new due 3950. No UDHARO bucket anywhere.
    const day = await admin.get('/api/shifts/day-summary');
    assert.equal(day.status, 200, JSON.stringify(day.data).slice(0, 300));
    assert.equal(day.data.bills, 8);
    assert.equal(day.data.paymentBreakdown.CASH, 3300);
    assert.equal(day.data.paymentBreakdown.ESEWA, 250);
    assert.equal(day.data.paymentBreakdown.CARD, 1000);
    assert.equal(day.data.paymentBreakdown.FONEPAY, 0);
    assert.equal(day.data.paymentBreakdown.QR, 0);
    assert.ok(!('UDHARO' in day.data.paymentBreakdown), 'no UDHARO collected bucket');
    assert.ok(!('UDHARO' in day.data.salesByMethod), 'no UDHARO salesByMethod bucket');
    assert.equal(day.data.cashSales, 3300);
    assert.equal(day.data.totalSales, 4550);
    assert.equal(day.data.newDue, 3950);
    assert.equal(day.data.totals.revenue, 8000);

    const current = await admin.get('/api/shifts/current');
    assert.equal(current.data.paymentBreakdown.CASH, 3300);
    assert.equal(current.data.paymentBreakdown.ESEWA, 250);
    assert.ok(!('UDHARO' in current.data.paymentBreakdown));
    assert.ok(!('UDHARO' in current.data.salesByMethod));
    assert.equal(current.data.cashSales, 3300);
    assert.equal(current.data.totalSales, 4550);
    assert.equal(current.data.expectedCash, 5000 + 3300, 'drawer = float + cash actually received');

    // --- Payment reconciliation: same collected story, gap explained. ---
    const recon = await admin.get('/api/reports/payment-reconciliation');
    assert.equal(recon.status, 200, JSON.stringify(recon.data));
    assert.equal(recon.data.billed, 8000);
    assert.ok(!recon.data.byMethod.some((m) => m.method === 'UDHARO'), 'no UDHARO collected row');
    const collected = Object.fromEntries(recon.data.byMethod.map((m) => [m.method, m.collected]));
    assert.equal(collected.CASH, 3300);
    assert.equal(collected.ESEWA, 250);
    assert.equal(collected.CARD, 1000);
    assert.equal(recon.data.totalCollected, 4550);
    assert.equal(recon.data.explainedGap.newDue, 3950);
    assert.equal(recon.data.explainedGap.previousDuePaid, 500);
  } finally {
    srv.stop();
  }
});
