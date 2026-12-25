// Phase 3: dynamic sidebar NFS QR — reserved codes are unique every time,
// admin-only end to end, and consumed by the next product entry.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';

test('reserved NFS codes: unique, admin-only, consumed on product create', async () => {
  const srv = await startServer(4194);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    const created = await admin.post('/api/auth/users', {
      name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier',
      permissions: ['inventory'], confirmPassword: PW,
    });
    assert.ok([200, 201].includes(created.status), JSON.stringify(created.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });

    // Every generation is a different, never-issued code.
    const r1 = await admin.post('/api/codes/reserve', {});
    const r2 = await admin.post('/api/codes/reserve', {});
    assert.equal(r1.status, 201, JSON.stringify(r1.data));
    assert.match(r1.data.nfsCode, /^NFS-\d{3,}$/);
    assert.notEqual(r1.data.nfsCode, r2.data.nfsCode);

    // Cashier cannot reserve, list, or consume.
    assert.equal((await cashier.post('/api/codes/reserve', {})).status, 403);
    assert.equal((await cashier.get('/api/codes/reserved')).status, 403);
    const cashierUse = await cashier.post('/api/products', {
      barcode: '3333333333333', name: 'Cashier Item', purchasePrice: 10, sellingPrice: 20, stock: 1,
      reservedNfsCode: r1.data.nfsCode,
    });
    assert.equal(cashierUse.status, 403, JSON.stringify(cashierUse.data));

    // Reserved list shows both, newest first.
    const list = await admin.get('/api/codes/reserved');
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.reserved.map((r) => r.nfsCode), [r2.data.nfsCode, r1.data.nfsCode]);

    // Unknown reserved code is refused.
    const bogus = await admin.post('/api/products', {
      barcode: '4444444444444', name: 'Bogus', purchasePrice: 10, sellingPrice: 20, stock: 1,
      reservedNfsCode: 'NFS-999999',
    });
    assert.equal(bogus.status, 400, JSON.stringify(bogus.data));

    // Consume r1 on product entry: product carries exactly that code.
    const p = await admin.post('/api/products', {
      barcode: '5555555555555', name: 'Pre-labelled Shoes', purchasePrice: 100, sellingPrice: 200, stock: 2,
      reservedNfsCode: r1.data.nfsCode,
    });
    assert.equal(p.status, 201, JSON.stringify(p.data));
    assert.equal(p.data.nfsCode, r1.data.nfsCode);

    // Consumed code leaves the reserved list and cannot be reused.
    const list2 = await admin.get('/api/codes/reserved');
    assert.deepEqual(list2.data.reserved.map((r) => r.nfsCode), [r2.data.nfsCode]);
    const reuse = await admin.post('/api/products', {
      barcode: '6666666666666', name: 'Reuse', purchasePrice: 10, sellingPrice: 20, stock: 1,
      reservedNfsCode: r1.data.nfsCode,
    });
    assert.equal(reuse.status, 409, JSON.stringify(reuse.data));

    // Auto-allocation still works and never collides with reserved codes.
    const auto = await admin.post('/api/products', {
      barcode: '7777777777777', name: 'Auto Item', purchasePrice: 10, sellingPrice: 20, stock: 1,
    });
    assert.equal(auto.status, 201);
    assert.notEqual(auto.data.nfsCode, r2.data.nfsCode);
  } finally {
    await srv.stop();
  }
});
