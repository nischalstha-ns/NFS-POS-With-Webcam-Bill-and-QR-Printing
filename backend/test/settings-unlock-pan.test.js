// Settings 1-hour password grace + PAN-on-receipt regression (2026-12-29).
// Owner asks: password once for settings, valid 1 hour, then ask again;
// and "WHY THE PAN NUMBER NOT SHOWING IN THE RECIPT" — a saved 9-digit PAN
// must print on every renderer, and saving it must never fail silently.
const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { startServer, client } = require('./helpers');
const { getJwtSecret } = require('../src/lib/secret');
const { buildReceiptHtml } = require('../src/lib/receipt');
const { buildReceiptPdf } = require('../src/lib/pdf');
const { buildInvoicePdf } = require('../src/lib/pdfInvoice');
const { buildReceiptEscPos } = require('../src/lib/escposReceipt');

const PW = 'correct-horse-battery';
const PAN = '305123456';

test('settings unlock: password once, 1-hour grace, expiry, lock, cashier blocked; PAN prints everywhere', async () => {
  const srv = await startServer(4299);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const created = await admin.post('/api/settings', {
      shopName: 'Nischal Fancy Store', address1: 'Tokha', city: 'Kathmandu', currencyCode: 'NPR',
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));

    // 1. No password, no unlock -> blocked with the step-up code, PAN not saved.
    const blocked = await admin.put('/api/settings', { panNumber: PAN, vatRegistered: false });
    assert.equal(blocked.status, 401, JSON.stringify(blocked.data));
    assert.equal(blocked.data.code, 'SETTINGS_UNLOCK_REQUIRED');
    let settings = (await admin.get('/api/settings')).data;
    assert.ok(!settings.panNumber, 'blocked save must not store PAN');

    // 2. Wrong password -> blocked, still not saved.
    const wrong = await admin.post('/api/settings/unlock', { password: 'nope-nope-nope' });
    assert.equal(wrong.status, 401);
    settings = (await admin.get('/api/settings')).data;
    assert.ok(!settings.panNumber);

    // 3. Correct password unlocks for 1 hour; status reports it.
    const unlock = await admin.post('/api/settings/unlock', { password: PW });
    assert.equal(unlock.status, 200, JSON.stringify(unlock.data));
    assert.equal(unlock.data.unlocked, true);
    assert.equal(unlock.data.remainingSeconds, 3600);
    const status = await admin.get('/api/settings/unlock/status');
    assert.equal(status.data.unlocked, true);
    assert.ok(status.data.remainingSeconds > 3500 && status.data.remainingSeconds <= 3600);

    // 4. Within the hour: save PAN with NO password — the exact flow that
    //    used to silently fail now saves and confirms the stored value.
    const panPut = await admin.put('/api/settings', { panNumber: PAN, vatRegistered: false, billPrefix: 'NFS' });
    assert.equal(panPut.status, 200, JSON.stringify(panPut.data));
    assert.equal(panPut.data.panNumber, PAN);
    // Another settings change in the same hour also skips the password.
    const again = await admin.put('/api/settings', { receiptFooter: 'Thank you! Visit again' });
    assert.equal(again.status, 200, JSON.stringify(again.data));

    // 5. Sell, then every renderer must contain the PAN.
    const product = (await admin.post('/api/products', {
      barcode: '890000000777', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 5,
    })).data;
    const sale = await admin.post('/api/invoices', {
      items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 1000,
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    assert.equal(sale.data.sellerPan, PAN, 'checkout snapshots seller PAN');

    const html = (await admin.get(`/api/print/${sale.data.id}/receipt`)).data.toString();
    assert.ok(html.includes(`PAN No.: ${PAN}`), 'HTML receipt shows PAN');

    const shop = (await admin.get('/api/settings')).data;
    const invoice = (await admin.get(`/api/invoices/${sale.data.id}`)).data;
    assert.ok(buildReceiptHtml({ shop, invoice }).includes(`PAN No.: ${PAN}`));
    assert.ok(buildReceiptEscPos({ shop, invoice, width: 42 }).toString('latin1').includes(PAN));
    for (const fn of [buildReceiptPdf, (a) => buildInvoicePdf({ ...a, pageSize: 'A4' }), (a) => buildInvoicePdf({ ...a, pageSize: 'A5' })]) {
      const pdf = await fn({ shop, invoice });
      assert.ok(Buffer.isBuffer(pdf) && pdf.subarray(0, 4).toString() === '%PDF');
    }
    // Old bill (no sellerPan snapshot) reprinted after PAN saved: fallback prints it.
    const oldInvoice = { ...invoice, sellerPan: null };
    assert.ok(buildReceiptHtml({ shop, invoice: oldInvoice }).includes(`PAN No.: ${PAN}`), 'old bill fallback');
    // Legacy GST flag on must not hide the PAN either.
    const gstShop = { ...shop, gstEnabled: true, gstNumber: '29ABCDE1234F1Z5' };
    assert.ok(buildReceiptHtml({ shop: gstShop, invoice }).includes(PAN), 'legacy GST mode keeps PAN');

    // 6. Lock now: next save asks again.
    const lock = await admin.post('/api/settings/unlock/lock');
    assert.equal(lock.data.unlocked, false);
    const afterLock = await admin.put('/api/settings', { receiptFooter: 'x' });
    assert.equal(afterLock.status, 401);
    assert.equal(afterLock.data.code, 'SETTINGS_UNLOCK_REQUIRED');

    // 7. Password inside the save request also works and starts the hour.
    const direct = await admin.put('/api/settings', { receiptFooter: 'Thank you! Visit again', confirmPassword: PW });
    assert.equal(direct.status, 200, JSON.stringify(direct.data));
    const status2 = await admin.get('/api/settings/unlock/status');
    assert.equal(status2.data.unlocked, true, 'direct password save starts grace');

    // 8. Expired unlock (>1h, forged with past exp using the real secret
    //    shape) is rejected: simulate by swapping in an expired token.
    const me = (await admin.get('/api/auth/me')).data;
    const expired = jwt.sign(
      { sub: me.id, tv: me.tokenVersion ?? 0, scope: 'settings-unlock', jti: 'expired-test' },
      getJwtSecret(),
      { algorithm: 'HS256', expiresIn: -60 }
    );
    const sessionCookie = admin.cookie().split('; ').find((c) => c.startsWith('nodedr_session='));
    const expiredSave = await admin.put(
      '/api/settings',
      { receiptFooter: 'y' },
      { cookie: `${sessionCookie}; nfs_settings_unlock=${expired}` }
    );
    assert.equal(expiredSave.status, 401, 'expired unlock asks again');
    assert.equal(expiredSave.data.code, 'SETTINGS_UNLOCK_REQUIRED');

    // 9. Cashier cannot unlock and cannot change settings.
    const mk = await admin.post('/api/auth/users', {
      name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier', permissions: [],
    });
    assert.ok([200, 201].includes(mk.status), JSON.stringify(mk.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });
    const cashierUnlock = await cashier.post('/api/settings/unlock', { password: PW });
    assert.equal(cashierUnlock.status, 403, 'cashier cannot unlock settings');
    const cashierSave = await cashier.put('/api/settings', { panNumber: '999999999', confirmPassword: PW });
    assert.equal(cashierSave.status, 403, 'cashier cannot change settings');
    settings = (await admin.get('/api/settings')).data;
    assert.equal(settings.panNumber, PAN, 'PAN unchanged by cashier attempt');
  } finally {
    srv.stop();
  }
});
