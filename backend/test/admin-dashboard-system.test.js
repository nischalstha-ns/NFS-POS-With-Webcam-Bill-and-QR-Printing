// Admin dashboard aggregate + hardware/low-resource check (ecosystem gap).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { classify } = require('../src/lib/systemCheck');

test('classify: low RAM / low disk flagged, healthy device not', () => {
  assert.equal(classify({ totalMemMb: 2048, cpuCount: 2, diskFreeMb: 9000 }).lowResource, true);
  assert.ok(classify({ totalMemMb: 2048, cpuCount: 2, diskFreeMb: 9000 }).recommendations.includes('use-lowend-profile'));
  assert.equal(classify({ totalMemMb: 8192, cpuCount: 4, diskFreeMb: 500 }).lowResource, true);
  assert.equal(classify({ totalMemMb: 8192, cpuCount: 4, diskFreeMb: 50000 }).lowResource, false);
  assert.equal(classify({ totalMemMb: null, cpuCount: null, diskFreeMb: null }).lowResource, false);
});

let srv, api;
before(async () => {
  srv = await startServer();
  api = client(srv.base);
  const reg = await api.post('/api/auth/register', { name: 'Admin', email: 'a@shop.test', password: 'correct-horse-battery' });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  await api.post('/api/auth/login', { email: 'a@shop.test', password: 'correct-horse-battery' });
  await api.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
});
after(() => srv.stop());

test('admin-dashboard: periods, inventory, best, staff, recent in one call', async () => {
  const prod = await api.post('/api/products', { name: 'Kurta', barcode: 'AD-1', purchasePrice: 500, sellingPrice: 1000, stock: 3, lowStockThreshold: 5 });
  assert.equal(prod.status, 201, JSON.stringify(prod.data));
  const sale = await api.post('/api/invoices', {
    items: [{ productId: prod.data.id, quantity: 2 }],
    paymentMethod: 'CASH', amountPaid: 2000, checkoutKey: 'admin-dash-1',
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  const r = await api.get('/api/reports/admin-dashboard');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const k of ['daily', 'weekly', 'monthly']) {
    assert.equal(r.data.periods[k].current.revenue, 2000, k);
    assert.equal(r.data.periods[k].current.grossProfit, 1000, k);
    assert.equal(r.data.periods[k].current.bills, 1, k);
  }
  assert.equal(r.data.inventory.costValue, 500); // 1 left x 500
  assert.equal(r.data.lowStock.length, 1);
  assert.equal(r.data.bestSellers[0].name, 'Kurta');
  assert.equal(r.data.bestSellers[0].profit, 1000);
  assert.equal(r.data.staffTransactions[0].revenue, 2000);
  assert.equal(r.data.recentTransactions[0].invoiceNumber, sale.data.invoiceNumber);
});

test('offline status carries honest system/hardware check', async () => {
  const r = await api.get('/api/offline/status');
  assert.equal(r.status, 200);
  assert.ok(r.data.system.totalMemMb > 0);
  assert.equal(typeof r.data.system.lowResource, 'boolean');
  assert.match(r.data.system.hardware.cameraScanner, /not-detectable/);
  assert.match(r.data.system.hardware.usbScanner, /not-detectable/);
});
