// Final system-audit fixes: shift drawer totals include split cash and
// standalone cash refunds; product list works past 1000 products (P2029).
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';

test('shift expectedCash counts split cash + standalone cash refund', async () => {
  const srv = await startServer(4299);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    const prod = (await admin.post('/api/products', {
      barcode: '890000000301', name: 'Shoes', purchasePrice: 500, sellingPrice: 1000, stock: 10,
    })).data;
    assert.equal((await admin.post('/api/shifts/open', { openingFloat: 5000 })).status, 201);

    // Split sale Rs.1000: eSewa 600 + cash 400 (eSewa must be enabled).
    await admin.put('/api/settings', { esewaEnabled: true, confirmPassword: PW });
    const sale = await admin.post('/api/invoices', {
      items: [{ productId: prod.id, quantity: 1 }],
      payments: [{ method: 'ESEWA', amount: 600 }, { method: 'CASH', amount: 400 }],
      checkoutKey: 'audit-shift-1',
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));

    // Standalone cash refund of the same item: Rs.1000 out of drawer.
    const lineId = sale.data.items[0].id;
    const ret = await admin.post('/api/returns', {
      invoiceId: sale.data.id,
      items: [{ invoiceItemId: lineId, quantity: 1 }],
      refundMethod: 'CASH',
      confirmPassword: PW,
    });
    assert.equal(ret.status, 201, JSON.stringify(ret.data));

    const current = await admin.get('/api/shifts/current');
    assert.equal(current.status, 200);
    assert.equal(current.data.cashSales, 400, 'split cash portion counted');
    assert.equal(current.data.cashRefunds, 1000, 'standalone cash refund counted');
    assert.equal(current.data.expectedCash, 5000 + 400 - 1000);
  } finally {
    srv.stop();
  }
});

test('GET /api/products works with >1000 products', async () => {
  const srv = await startServer(4298);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const Database = require('better-sqlite3');
    const db = new Database(srv.dbPath);
    const ins = db.prepare(
      'INSERT INTO Product (barcode, name, purchasePrice, sellingPrice, stock, createdAt, updatedAt) VALUES (?, ?, 10, 20, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)'
    );
    db.transaction(() => { for (let i = 0; i < 1100; i++) ins.run('BC' + i, 'Product ' + i); })();
    db.close();
    const list = await admin.get('/api/products?limit=2000');
    assert.equal(list.status, 200, JSON.stringify(list.data).slice(0, 200));
    assert.equal(list.data.length, 1100);
    assert.ok(Array.isArray(list.data[0].variants));
  } finally {
    srv.stop();
  }
});
