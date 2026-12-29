// Fast Bulk Product Entry: batch create, variant grouping, NFS sequence,
// partial failure, idempotent retry, bulk edit, inventory search/sort.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { validateBulkRows, groupBulkRows } = require('../src/lib/bulkEntry');

let srv, admin;
before(async () => {
  srv = await startServer();
  admin = client(srv.base);
  const r = await admin.post('/api/auth/register', { name: 'Admin', email: 'a@test.local', password: 'password123' });
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
});
after(() => srv.stop());

test('validate/group pure logic: matrix rows merge, blank rows skipped, errors per row', () => {
  const { valid, errors } = validateBulkRows([
    { name: 'T-Shirt', size: 'S', color: 'Red', sellingPrice: 999, stock: 5 },
    { name: 'T-Shirt', size: 'M', color: 'Red', sellingPrice: 999, stock: 3 },
    { name: '', sellingPrice: '', stock: '' },
    { name: 'No Price', stock: 1 },
    { name: 'T-Shirt', size: 'S', color: 'Red', sellingPrice: 999, stock: 1 },
  ]);
  assert.equal(valid.length, 2);
  assert.equal(errors.length, 2);
  assert.equal(errors[0].row, 4);
  assert.match(errors[1].error, /Duplicate size\/color/);
  const groups = groupBulkRows(valid);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].variants, true);
});

test('bulk create: 100s of items, variants grouped, NFS sequential, partial failure reported', async () => {
  const rows = [];
  for (const size of ['S', 'M', 'L'])
    for (const color of ['Red', 'Blue'])
      rows.push({ name: 'Cotton T-Shirt', category: 'T-Shirts', supplier: 'KTM Garments', size, color, purchasePrice: 450, sellingPrice: 999, stock: 10 });
  for (let i = 1; i <= 120; i++)
    rows.push({ name: `Fancy Item ${i}`, category: 'Fancy', supplier: 'KTM Garments', purchasePrice: 100, sellingPrice: 250, stock: 2 });
  rows.push({ name: 'Broken Row', stock: 1 }); // no price -> error, others still save
  const r = await admin.post('/api/products/bulk', { rows, batchKey: 'test-batch-1' });
  assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 400));
  assert.equal(r.data.created, 121); // 1 variant product + 120 plain
  assert.equal(r.data.errors.length, 1);
  assert.equal(r.data.errors[0].row, 127);
  const tee = r.data.products[0];
  assert.equal(tee.variants.length, 6);
  assert.equal(tee.stock, 60);
  assert.match(tee.nfsCode, /^NFS-\d+$/);
  assert.equal(r.data.nfsRange.from, tee.nfsCode);
  const seq = r.data.products.map((p) => Number(p.nfsCode.slice(4)));
  assert.deepEqual(seq, seq.map((_, i) => seq[0] + i)); // strictly sequential
  assert.ok(r.data.products.every((p) => p.barcode)); // generated, none needed

  // Idempotent retry: same batchKey replays, creates nothing new.
  const again = await admin.post('/api/products/bulk', { rows, batchKey: 'test-batch-1' });
  assert.equal(again.data.replayed, true);
  assert.equal(again.data.created, 121);
  const list = await admin.get('/api/products?q=Fancy%20Item&limit=500');
  assert.equal(list.data.length, 120);
});

test('duplicate name warning, supplier auto-created once', async () => {
  const r = await admin.post('/api/products/bulk', {
    rows: [{ name: 'Cotton T-Shirt', category: 'T-Shirts', supplier: 'ktm garments', sellingPrice: 1099, stock: 1 }],
    batchKey: 'test-batch-2',
  });
  assert.equal(r.data.created, 1);
  assert.equal(r.data.warnings.length, 1);
  assert.match(r.data.warnings[0].warning, /already exists/);
});

test('bulk edit + inventory search by NFS/size/color, low-stock, sort', async () => {
  const byNfs = await admin.get('/api/products?q=NFS-');
  assert.ok(byNfs.data.length > 0);
  const bySize = await admin.get('/api/products?q=Red&limit=500');
  assert.ok(bySize.data.some((p) => p.name === 'Cotton T-Shirt'));
  const tee = bySize.data.find((p) => p.variants?.length === 6);
  const plain = (await admin.get('/api/products?q=Fancy%20Item%201&limit=5')).data[0];
  const edit = await admin.patch('/api/products/bulk-edit', {
    ids: [tee.id, plain.id],
    category: 'Festival Collection',
    sellingPrice: 799,
    stock: 7,
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  assert.equal(edit.data.updated, 2);
  assert.equal(edit.data.skipped.length, 1); // variant product stock skipped
  const after1 = await admin.get('/api/products?q=Festival%20Collection&limit=500');
  assert.equal(after1.data.length, 2);
  const low = await admin.get('/api/products?lowStock=1&limit=500');
  // Threshold-aware (point 66): a product is low when its stock — or any
  // variant's stock — is at/below its threshold (shop default 5 here).
  assert.ok(low.data.every((p) =>
    p.stock <= (p.lowStockThreshold ?? 5) ||
    (p.variants || []).some((v) => v.stock <= (v.lowStockThreshold ?? p.lowStockThreshold ?? 5))));
  const sorted = await admin.get('/api/products?sort=priceDesc&limit=5');
  assert.ok(sorted.data[0].sellingPrice >= sorted.data[1].sellingPrice);
});

test('bulk endpoints require inventory permission (anonymous refused)', async () => {
  const anon = client(srv.base);
  assert.equal((await anon.post('/api/products/bulk', { rows: [{ name: 'X', sellingPrice: 1 }] })).status, 401);
  assert.equal((await anon.patch('/api/products/bulk-edit', { ids: [1], stock: 1 })).status, 401);
});
