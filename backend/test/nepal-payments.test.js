// Nepal payments: eSewa / FonePay / generic QR — admin settings, QR image
// upload, POS recording (single + split), disabled-method guard.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const {
  nepalPaymentConfig,
  enabledNepalMethods,
  assertNepalMethodsEnabled,
  paymentMethodLabel,
} = require('../src/lib/nepalPayments');

const PW = 'correct-horse-battery';
// 1x1 transparent PNG.
const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('nepalPayments unit: config mapping, enabled filter, guard, labels', () => {
  const settings = {
    esewaEnabled: true, esewaLabel: '', esewaAccountId: '9800000000',
    esewaMerchantName: 'Nischal Fancy Store', esewaQrFile: 'abc.png', esewaInstructions: '',
    fonepayEnabled: false, qrEnabled: true, qrLabel: 'Bank QR',
  };
  const esewa = nepalPaymentConfig(settings, 'ESEWA');
  assert.equal(esewa.enabled, true);
  assert.equal(esewa.label, 'eSewa', 'empty label falls back to brand');
  assert.equal(esewa.accountId, '9800000000');
  assert.equal(nepalPaymentConfig(settings, 'QR').label, 'Bank QR', 'admin label wins');
  assert.equal(nepalPaymentConfig(settings, 'CASH'), null);
  assert.deepEqual(enabledNepalMethods(settings).map((c) => c.method), ['ESEWA', 'QR']);
  assert.deepEqual(enabledNepalMethods(null), []);
  assert.doesNotThrow(() => assertNepalMethodsEnabled(settings, ['CASH', 'ESEWA', 'QR']));
  assert.throws(() => assertNepalMethodsEnabled(settings, ['FONEPAY']), /FonePay is not enabled/);
  assert.equal(paymentMethodLabel('ESEWA'), 'eSewa');
  assert.equal(paymentMethodLabel('QR'), 'QR Payment');
  assert.equal(paymentMethodLabel('SPLIT'), 'Split');
});

test('nepal payments API: admin config, QR upload, cashier limits, sales', async () => {
  const srv = await startServer(4198);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const created = await admin.post('/api/settings', { shopName: 'Nischal Fancy Store', address1: 'Tokha', currencyCode: 'NPR' });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.esewaEnabled, false, 'disabled by default');
    assert.equal(created.data.currencySymbol, 'Rs.');

    const mkUser = await admin.post('/api/auth/users', {
      name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier', permissions: [], confirmPassword: PW,
    });
    assert.ok([200, 201].includes(mkUser.status), JSON.stringify(mkUser.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });

    const product = (await admin.post('/api/products', {
      barcode: '890000000101', name: 'Shoes', purchasePrice: 1000, sellingPrice: 2000, stock: 50,
    })).data;

    // Disabled method cannot be recorded, even by a direct API call.
    const disabledSale = await cashier.post('/api/invoices', {
      items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'ESEWA',
    });
    assert.equal(disabledSale.status, 400, JSON.stringify(disabledSale.data));
    assert.match(disabledSale.data.error, /eSewa is not enabled/);

    // Cashier cannot change payment settings or upload a QR.
    const cashierPut = await cashier.put('/api/settings', { esewaEnabled: true, confirmPassword: PW });
    assert.equal(cashierPut.status, 403, JSON.stringify(cashierPut.data));
    const cashierQr = await cashier.put('/api/settings/payment-qr/ESEWA', { image: PNG_1PX, confirmPassword: PW });
    assert.equal(cashierQr.status, 403, JSON.stringify(cashierQr.data));

    // Admin enables eSewa + FonePay (QR stays disabled) with account details.
    const put = await admin.put('/api/settings', {
      esewaEnabled: true, esewaAccountId: '9808548593', esewaMerchantName: 'Nischal Fancy Store',
      fonepayEnabled: true, fonepayAccountId: '9808548593', fonepayLabel: 'FonePay (bank)',
      confirmPassword: PW,
    });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    assert.equal(put.data.esewaEnabled, true);
    assert.equal(put.data.qrEnabled, false);

    // Partial update must not reset the other Nepal fields.
    const put2 = await admin.put('/api/settings', { esewaInstructions: 'Remarks: bill number', confirmPassword: PW });
    assert.equal(put2.data.esewaEnabled, true, 'partial PUT keeps esewaEnabled');
    assert.equal(put2.data.fonepayEnabled, true, 'partial PUT keeps fonepayEnabled');

    // QR upload: valid PNG accepted, non-image rejected, unknown method 400.
    const up = await admin.put('/api/settings/payment-qr/ESEWA', { image: PNG_1PX, confirmPassword: PW });
    assert.equal(up.status, 200, JSON.stringify(up.data));
    assert.match(up.data.qrFile, /^[a-f0-9]{32}\.png$/);
    const badImg = await admin.put('/api/settings/payment-qr/ESEWA', {
      image: 'data:image/png;base64,' + Buffer.from('not an image').toString('base64'), confirmPassword: PW,
    });
    assert.equal(badImg.status, 400, JSON.stringify(badImg.data));
    const badMethod = await admin.put('/api/settings/payment-qr/KHALTI', { image: PNG_1PX, confirmPassword: PW });
    assert.equal(badMethod.status, 400);

    // Cashier can read settings (checkout display) and the QR image...
    const cashierSettings = await cashier.get('/api/settings');
    assert.equal(cashierSettings.data.esewaAccountId, '9808548593');
    assert.equal(cashierSettings.data.esewaQrFile, up.data.qrFile);
    const qrImg = await cashier.get(`/api/settings/payment-qr/${up.data.qrFile}`);
    assert.equal(qrImg.status, 200);
    assert.match(qrImg.headers.get('content-type'), /image\/png/);
    // ...but anonymous callers see none of the Nepal config.
    const anon = await client(srv.base).get('/api/settings');
    assert.equal(anon.data.esewaAccountId, undefined);
    assert.equal(anon.data.esewaEnabled, undefined);
    const anonQr = await client(srv.base).get(`/api/settings/payment-qr/${up.data.qrFile}`);
    assert.equal(anonQr.status, 401);

    // eSewa sale recorded distinctly, paid in full, one payment row.
    const esewaSale = await cashier.post('/api/invoices', {
      items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'ESEWA', checkoutKey: 'nepal-esewa-1',
    });
    assert.equal(esewaSale.status, 201, JSON.stringify(esewaSale.data));
    assert.equal(esewaSale.data.paymentMethod, 'ESEWA');
    assert.equal(esewaSale.data.amountPaid, 2000);
    assert.equal(esewaSale.data.changeDue, 0);
    assert.deepEqual(esewaSale.data.payments.map((p) => [p.method, p.amount]), [['ESEWA', 2000]]);

    // Split: cash + eSewa, cash over-tender gives change, rows net of change.
    const split = await cashier.post('/api/invoices', {
      items: [{ productId: product.id, quantity: 1 }],
      payments: [{ method: 'ESEWA', amount: 1200 }, { method: 'CASH', amount: 1000 }],
    });
    assert.equal(split.status, 201, JSON.stringify(split.data));
    assert.equal(split.data.paymentMethod, 'SPLIT');
    assert.equal(split.data.changeDue, 200);
    assert.deepEqual(split.data.payments.map((p) => [p.method, p.amount]), [['ESEWA', 1200], ['CASH', 800]]);

    // Split with a disabled method (QR) is rejected; nothing billed.
    const before = (await admin.get('/api/invoices')).data.length;
    const splitDisabled = await cashier.post('/api/invoices', {
      items: [{ productId: product.id, quantity: 1 }],
      payments: [{ method: 'QR', amount: 2000 }],
    });
    assert.equal(splitDisabled.status, 400, JSON.stringify(splitDisabled.data));
    assert.match(splitDisabled.data.error, /QR Payment is not enabled/);
    assert.equal((await admin.get('/api/invoices')).data.length, before);

    // Non-cash overpay still rejected for Nepal methods.
    const overpay = await cashier.post('/api/invoices', {
      items: [{ productId: product.id, quantity: 1 }],
      payments: [{ method: 'FONEPAY', amount: 2001 }],
    });
    assert.equal(overpay.status, 400, JSON.stringify(overpay.data));

    // Analytics payment mix includes ESEWA distinctly.
    const analytics = await admin.get('/api/invoices/analytics');
    const mix = Object.fromEntries(analytics.data.paymentMethods.map((m) => [m.method, m]));
    assert.equal(mix.ESEWA.count, 1);
    assert.equal(mix.ESEWA.revenue, 2000);
    assert.equal(mix.SPLIT.count, 1);

    // Admin removes the QR; settings reflect it.
    const del = await admin.del('/api/settings/payment-qr/ESEWA', { confirmPassword: PW });
    assert.equal(del.status, 204);
    assert.equal((await admin.get('/api/settings')).data.esewaQrFile, null);
  } finally {
    srv.stop();
  }
});
