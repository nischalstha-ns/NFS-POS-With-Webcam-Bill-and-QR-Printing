// Sidebar Note section: note saved on invoice at checkout, printed on
// bill renderers, editable after sale by admin/manager only (audited).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { buildReceiptHtml } = require('../src/lib/receipt');
const { buildReceiptEscPos } = require('../src/lib/escposReceipt');

const PW = 'correct-horse-battery';

test('note: checkout save/trim, edit permission, print', async () => {
  const srv = await startServer(4322);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    const shirt = (await admin.post('/api/products', {
      barcode: '3000000000002', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 10,
    })).data;

    const sale = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1 }],
      paymentMethod: 'CASH', amountPaid: 1000,
      note: '  Alteration on Friday  ',
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    assert.equal(sale.data.note, 'Alteration on Friday');

    // Too-long note rejected.
    const long = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1 }],
      paymentMethod: 'CASH', amountPaid: 1000, note: 'x'.repeat(501),
    });
    assert.equal(long.status, 400);

    // Admin edits note after sale.
    const edited = await admin.patch(`/api/invoices/${sale.data.id}/note`, { note: 'Gift wrap done' });
    assert.equal(edited.status, 200, JSON.stringify(edited.data));
    assert.equal(edited.data.note, 'Gift wrap done');

    // Cashier cannot edit.
    const mk = await admin.post('/api/auth/users', { name: 'Cashier', email: 'c@example.com', password: 'cashier-pass-1', role: 'cashier', permissions: [], confirmPassword: PW });
    assert.ok([200, 201].includes(mk.status), JSON.stringify(mk.data));
    const cashier = client(srv.base);
    const login = await cashier.post('/api/auth/login', { email: 'c@example.com', password: 'cashier-pass-1' });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    const denied = await cashier.patch(`/api/invoices/${sale.data.id}/note`, { note: 'hacked' });
    assert.equal(denied.status, 403, JSON.stringify(denied.data));

    // Print renderers include note above footer; absent note prints nothing.
    const shop = { shopName: 'NFS', receiptFooter: 'Thank You! Visit Again.' };
    const inv = { ...sale.data, note: 'Gift wrap done', items: sale.data.items || [] };
    const html = buildReceiptHtml({ shop, invoice: inv });
    assert.ok(html.includes('Note: Gift wrap done'));
    assert.ok(html.indexOf('Note:') < html.indexOf('Thank You'));
    const esc = buildReceiptEscPos({ shop, invoice: inv }).toString('latin1');
    assert.ok(esc.includes('Note: Gift wrap done'));
    const noNote = buildReceiptHtml({ shop, invoice: { ...inv, note: null } });
    assert.ok(!noNote.includes('Note:'));
  } finally {
    await srv.stop();
  }
});

test('dena baki: exchange refund to dena, list, pay cash, ledger net', async () => {
  const srv = await startServer(4323);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    const shirt = (await admin.post('/api/products', { barcode: '3000000000003', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 10 })).data;
    const cust = { customerName: 'Sita', customerPhone: '9800000001' };
    const sale = await admin.post('/api/invoices', { items: [{ productId: shirt.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 1000, ...cust });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    const itemId = sale.data.items[0].id;
    // Exchange/return with refund kept as dena baki (CREDIT).
    const ret = await admin.post('/api/invoices', {
      items: [], returns: [{ invoiceId: sale.data.id, items: [{ invoiceItemId: itemId, quantity: 1 }] }],
      refundMode: 'CREDIT', confirmPassword: PW, ...cust,
    });
    assert.equal(ret.status, 201, JSON.stringify(ret.data));
    assert.equal(ret.data.refundValue, 1000);

    const list = await admin.get('/api/customers/dena-baki');
    assert.equal(list.status, 200, JSON.stringify(list.data));
    assert.equal(list.data.totalDenaBaki, 1000);
    assert.equal(list.data.customers[0].name, 'Sita');
    assert.ok(list.data.customers[0].sources.length >= 1);
    const cid = list.data.customers[0].id;

    // Open shift, pay 400 cash out -> drawer OUT, balance 600.
    await admin.post('/api/shifts/open', { openingCash: 5000 });
    const pay = await admin.post(`/api/customers/${cid}/dena-baki-pay`, { amount: 400, method: 'CASH' });
    assert.equal(pay.status, 200, JSON.stringify(pay.data));
    assert.equal(pay.data.remaining, 600);
    const list2 = await admin.get('/api/customers/dena-baki');
    assert.equal(list2.data.totalDenaBaki, 600);

    // Ledger net = lina - dena = -600, dena events present.
    const ledger = await admin.get(`/api/customers/${cid}/ledger`);
    assert.equal(ledger.status, 200, JSON.stringify(ledger.data));
    const types = ledger.data.events.map((e) => e.type);
    assert.ok(types.includes('DENA_BAKI'), types.join(','));
    assert.ok(types.includes('DENA_BAKI_PAID'), types.join(','));
  } finally { await srv.stop(); }
});
