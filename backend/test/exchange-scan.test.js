// Easy exchange by QR scan (audit 69): bill QR, unit QR, product barcode
// resolve to the original bill; already-returned / not-sold / not-found
// blocked plainly; difference calc; receipt carries the bill QR.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { parseBillPayload, billQrPayload, exchangeDifference } = require('../src/lib/exchangeScan');
const { buildReceiptHtml } = require('../src/lib/receipt');

const PW = 'correct-horse-battery';

test('bill payload parsing + difference calc', () => {
  assert.deepEqual(parseBillPayload('NFS-BILL:NFS-2083/84-0001'), { invoiceNumber: 'NFS-2083/84-0001' });
  assert.deepEqual(parseBillPayload('{"invoiceNumber":"INV-9"}'), { invoiceNumber: 'INV-9' });
  assert.deepEqual(parseBillPayload('https://shop.local/bill?invoiceId=42'), { invoiceId: 42 });
  assert.equal(parseBillPayload('3000000000011'), null);
  assert.equal(billQrPayload('INV-1'), 'NFS-BILL:INV-1');
  assert.deepEqual(exchangeDifference(1500, 1000), { diff: 500, customerPays: 500, refundToCustomer: 0, even: false });
  assert.deepEqual(exchangeDifference(800, 1000), { diff: -200, customerPays: 0, refundToCustomer: 200, even: false });
  assert.equal(exchangeDifference(1000, 1000).even, true);
});

test('exchange scan: bill QR, unit QR, barcode, duplicate return blocked', async () => {
  const srv = await startServer(4332);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });

    const shirt = (await admin.post('/api/products', {
      barcode: '3000000000028', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 3,
    })).data;
    const units = (await admin.get(`/api/codes/units?productId=${shirt.id}`)).data.units;
    const [soldCode, unsoldCode] = units.map((u) => u.code);

    // Not sold yet → plain block.
    let r = await admin.post('/api/returns/scan', { code: unsoldCode });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.code, 'EXCHANGE_NOT_SOLD');

    // Sell one piece to a named customer.
    const sale = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1, unitCodes: [soldCode] }],
      customerName: 'Ram', customerPhone: '9800000001',
      paymentMethod: 'CASH', amountPaid: 1000,
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    const inv = sale.data;

    // Receipt carries scannable bill QR.
    const html = buildReceiptHtml({
      shop: { shopName: 'NFS', address1: 'Tokha', currencySymbol: 'Rs.' },
      invoice: { ...inv, items: inv.items || [{ name: 'Shirt', quantity: 1, price: 1000, total: 1000, taxRate: 0 }] },
    });
    assert.ok(html.includes('Exchange: scan this QR'), 'receipt bill QR caption');
    assert.ok(html.includes(inv.invoiceNumber));

    // 1) Bill QR scan → bill + customer + validity + returnable line.
    r = await admin.post('/api/returns/scan', { code: billQrPayload(inv.invoiceNumber) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.kind, 'bill');
    assert.equal(r.data.invoice.customerName, 'Ram');
    assert.equal(r.data.lines[0].returnable, 1);
    assert.equal(r.data.lines[0].unitPaid, 1000);
    assert.equal(r.data.validity.expired, false);

    // 2) Unit QR scan → same bill, piece pre-selected.
    r = await admin.post('/api/returns/scan', { code: soldCode });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.kind, 'unit');
    assert.equal(r.data.invoice.id, inv.id);
    assert.equal(r.data.lines[0].preselectedQty, 1);
    assert.deepEqual(r.data.lines[0].unitCodes, [soldCode]);

    // Drafted subtraction: already queued → returnable drops to 0.
    r = await admin.post('/api/returns/scan', {
      code: soldCode,
      drafted: [{ invoiceId: inv.id, invoiceItemId: r.data.lines[0].invoiceItemId, quantity: 1 }],
    });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.code, 'EXCHANGE_ALREADY_RETURNED');

    // 3) Product barcode → candidate bill(s).
    r = await admin.post('/api/returns/scan', { code: '3000000000028' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.kind, 'product');
    assert.equal(r.data.invoice.id, inv.id);

    // 4) Unknown code → plain not found.
    r = await admin.post('/api/returns/scan', { code: 'NOPE-123' });
    assert.equal(r.status, 404);
    assert.equal(r.data.code, 'EXCHANGE_NOT_FOUND');

    // Exchange on a new bill: return shirt (1000), buy pricier item (1500),
    // customer pays 500 difference. Unit goes back to RETURNED.
    const pant = (await admin.post('/api/products', {
      barcode: '3000000000035', name: 'Pant', purchasePrice: 800, sellingPrice: 1500, stock: 2,
    })).data;
    const line = (await admin.post('/api/returns/scan', { code: soldCode })).data.lines[0];
    const exch = await admin.post('/api/invoices', {
      items: [{ productId: pant.id, quantity: 1 }],
      returns: [{
        invoiceId: inv.id,
        items: [{ invoiceItemId: line.invoiceItemId, quantity: 1, refundAmount: 1000, unitCodes: [soldCode], condition: 'GOOD' }],
      }],
      customerName: 'Ram', customerPhone: '9800000001',
      paymentMethod: 'CASH', amountPaid: 500,
      confirmPassword: PW,
    });
    assert.equal(exch.status, 201, JSON.stringify(exch.data));
    assert.equal(exch.data.returnValue, 1000);

    // Same piece again → already returned, blocked.
    r = await admin.post('/api/returns/scan', { code: soldCode });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    assert.equal(r.data.code, 'EXCHANGE_ALREADY_RETURNED');

    // Bill QR now shows everything returned.
    r = await admin.post('/api/returns/scan', { code: billQrPayload(inv.invoiceNumber) });
    assert.equal(r.status, 200);
    assert.equal(r.data.allReturned, true);
  } finally {
    await srv.stop();
  }
});
