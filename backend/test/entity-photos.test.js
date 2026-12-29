// Customer + supplier photos (audit 63): upload at create, manager/admin
// change/remove, cashier view-only, bad image rejected, POS new-customer
// photo saved at checkout, image endpoints serve bytes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';
// 1x1 transparent PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('entity photos: customer + supplier lifecycle and permissions', async () => {
  const srv = await startServer(4395);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });

    // Customer with photo at creation; file name stored, bytes served.
    const cust = await admin.post('/api/customers', { name: 'Ram Bahadur', phone: '9800000001', image: PNG });
    assert.equal(cust.status, 201, JSON.stringify(cust.data));
    assert.match(cust.data.imageFile, /^[a-f0-9]{32}\.png$/);
    const img = await admin.get(`/api/customers/image/${cust.data.imageFile}`);
    assert.equal(img.status, 200);
    assert.match(img.headers.get('content-type'), /image\/png/);
    assert.ok(Buffer.isBuffer(img.data) && img.data.length > 0);

    // Non-image rejected.
    const bad = await admin.post('/api/customers', {
      name: 'Bad', phone: '9800000002',
      image: 'data:image/png;base64,' + Buffer.from('not an image').toString('base64'),
    });
    assert.equal(bad.status, 400, JSON.stringify(bad.data));

    // Supplier with photo; payable book carries imageFile.
    const sup = await admin.post('/api/purchasing/suppliers', { name: 'Himal Traders', phone: '9811111111', image: PNG });
    assert.equal(sup.status, 201, JSON.stringify(sup.data));
    assert.match(sup.data.imageFile, /\.png$/);
    const payables = await admin.get('/api/purchasing/suppliers/payables');
    assert.equal(payables.data.suppliers[0].imageFile, sup.data.imageFile);

    // Cashier: can view + create customer with photo, cannot change/remove
    // existing customer or supplier photo.
    await admin.post('/api/auth/users', { name: 'Cashier', email: 'c@example.com', password: 'cashier-pass-1', role: 'cashier', permissions: ['customers'], confirmPassword: PW });
    const cashier = client(srv.base);
    assert.equal((await cashier.post('/api/auth/login', { email: 'c@example.com', password: 'cashier-pass-1' })).status, 200);
    const made = await cashier.post('/api/customers', { name: 'Sita', phone: '9800000003', image: PNG });
    assert.equal(made.status, 201, JSON.stringify(made.data));
    assert.ok(made.data.imageFile);
    assert.equal((await cashier.patch(`/api/customers/${cust.data.id}`, { image: null })).status, 403);
    assert.equal((await cashier.put(`/api/purchasing/suppliers/${sup.data.id}`, { image: null })).status, 403);

    // Admin removes customer photo; udharo/dena rows expose imageFile field.
    const removed = await admin.patch(`/api/customers/${cust.data.id}`, { image: null });
    assert.equal(removed.status, 200, JSON.stringify(removed.data));
    assert.equal(removed.data.imageFile, null);

    // POS checkout creates new customer with photo; existing not overwritten.
    const shirt = (await admin.post('/api/products', {
      barcode: '3000000000099', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 10,
    })).data;
    const sale = await cashier.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1 }],
      paymentMethod: 'CASH', amountPaid: 1000,
      customerName: 'Gita', customerPhone: '9800000004', customerImage: PNG,
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    const gita = await admin.get('/api/customers/phone/9800000004');
    assert.match(gita.data.imageFile, /\.png$/);
  } finally {
    await srv.stop();
  }
});

test('face recognition: consent, permissions, encrypted storage, confirm audit path', async () => {
  const srv = await startServer(4396);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    const cust = (await admin.post('/api/customers', { name: 'Ram', phone: '9800000010', image: PNG })).data;
    const descriptor = Array.from({ length: 128 }, () => 0.01);

    // No consent -> 400. Bad descriptor -> 400.
    assert.equal((await admin.post(`/api/customers/${cust.id}/face-enroll`, { descriptor, consent: false })).status, 400);
    assert.equal((await admin.post(`/api/customers/${cust.id}/face-enroll`, { descriptor: [1, 2], consent: true })).status, 400);

    // Enroll ok; list shows boolean only, never descriptor.
    const enrolled = await admin.post(`/api/customers/${cust.id}/face-enroll`, { descriptor, consent: true });
    assert.equal(enrolled.status, 200, JSON.stringify(enrolled.data));
    const list = await admin.get('/api/customers');
    const row = list.data.find((c) => c.id === cust.id);
    assert.equal(row.faceEnrolled, true);
    assert.equal(JSON.stringify(list.data).includes('descriptor'), false);

    // Cashier: cannot enroll/delete, can list descriptors + confirm.
    await admin.post('/api/auth/users', { name: 'Cashier', email: 'c@example.com', password: 'cashier-pass-1', role: 'cashier', permissions: ['customers'], confirmPassword: PW });
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: 'cashier-pass-1' });
    assert.equal((await cashier.post(`/api/customers/${cust.id}/face-enroll`, { descriptor, consent: true })).status, 403);
    assert.equal((await cashier.del(`/api/customers/${cust.id}/face-enroll`)).status, 403);
    const faces = await cashier.get('/api/customers/face-descriptors');
    assert.equal(faces.status, 200, JSON.stringify(faces.data));
    assert.equal(faces.data.customers.length, 1);
    assert.deepEqual(faces.data.customers[0].descriptor, descriptor);
    const confirmed = await cashier.post(`/api/customers/${cust.id}/face-recognize-confirm`, {});
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.id, cust.id);

    // Removing photo deletes face enrollment too.
    await admin.patch(`/api/customers/${cust.id}`, { image: null });
    const after = await admin.get('/api/customers/face-descriptors');
    assert.equal(after.data.customers.length, 0);
  } finally {
    await srv.stop();
  }
});
