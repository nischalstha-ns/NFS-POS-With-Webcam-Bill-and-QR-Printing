// Unique QR per piece (audit 64): auto-generate on stock, scan pins the
// exact unit, checkout removes it from Available, duplicate/sold blocked,
// return puts it back, backfill + reconcile + permissions.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { formatUnitCode, isUnitCode, wholePieces } = require('../src/lib/unitCodes');

const PW = 'correct-horse-battery';

test('unit code format helpers', () => {
  assert.equal(formatUnitCode('NFS-001', 7), 'NFS-001-0007');
  assert.equal(formatUnitCode('NFS-123', 12345), 'NFS-123-12345');
  assert.ok(isUnitCode('nfs-001-0007'));
  assert.ok(!isUnitCode('NFS-001'));
  assert.equal(wholePieces(2.5), 2);
  assert.equal(wholePieces(-1), 0);
});

test('unit QR lifecycle: generate, sell, remove, duplicate, return, backfill', async () => {
  const srv = await startServer(4331);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });

    // New product with stock 3 auto-generates 3 unique unit QRs.
    const shirt = (await admin.post('/api/products', {
      barcode: '3000000000011', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 3,
    })).data;
    let units = (await admin.get(`/api/codes/units?productId=${shirt.id}`)).data;
    assert.equal(units.total, 3, JSON.stringify(units));
    assert.equal(units.summary.byStatus.AVAILABLE, 3);
    const codes = units.units.map((u) => u.code);
    assert.equal(new Set(codes).size, 3);
    assert.ok(codes.every((c) => c.startsWith(`${shirt.nfsCode}-`)), codes.join(','));

    // Scan pins exact unit.
    const scan = await admin.get(`/api/products/scan/${codes[0]}`);
    assert.equal(scan.status, 200, JSON.stringify(scan.data));
    assert.equal(scan.data.unitCode, codes[0]);
    assert.equal(scan.data.product.id, shirt.id);

    // Duplicate unit on one bill blocked.
    const dup = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 2, unitCodes: [codes[0], codes[0]] }],
      paymentMethod: 'CASH', amountPaid: 2000,
    });
    assert.equal(dup.status, 400, JSON.stringify(dup.data));

    // Sell scanned unit: removed from Available automatically.
    const sale = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1, unitCodes: [codes[0]] }],
      paymentMethod: 'CASH', amountPaid: 1000,
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    units = (await admin.get(`/api/codes/units?productId=${shirt.id}&status=AVAILABLE`)).data;
    assert.equal(units.total, 2);
    assert.ok(!units.units.some((u) => u.code === codes[0]));

    // Sold unit scan + resale blocked plainly.
    const soldScan = await admin.get(`/api/products/scan/${codes[0]}`);
    assert.equal(soldScan.status, 409);
    assert.match(soldScan.data.error, /already sold/i);
    const resale = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1, unitCodes: [codes[0]] }],
      paymentMethod: 'CASH', amountPaid: 1000,
    });
    assert.equal(resale.status, 409, JSON.stringify(resale.data));

    // Product-level sale (no scanned label) claims oldest unit FIFO.
    const fifoSale = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1 }],
      paymentMethod: 'CASH', amountPaid: 1000,
    });
    assert.equal(fifoSale.status, 201, JSON.stringify(fifoSale.data));
    units = (await admin.get(`/api/codes/units?productId=${shirt.id}&status=SOLD`)).data;
    assert.deepEqual(units.units.map((u) => u.code).sort(), [codes[0], codes[1]].sort());

    // Return the scanned unit: back as RETURNED and scannable again.
    const itemId = sale.data.items[0].id;
    const ret = await admin.post('/api/returns', {
      invoiceId: sale.data.id,
      items: [{ invoiceItemId: itemId, quantity: 1, unitCodes: [codes[0]] }],
      refundMethod: 'CASH', confirmPassword: PW,
    });
    assert.equal(ret.status, 201, JSON.stringify(ret.data));
    const back = (await admin.get(`/api/codes/units?search=${codes[0]}`)).data.units[0];
    assert.equal(back.status, 'RETURNED');
    const rescan = await admin.get(`/api/products/scan/${codes[0]}`);
    assert.equal(rescan.status, 200, JSON.stringify(rescan.data));

    // Variant product: units carry the variant; scan pins it.
    const shoe = (await admin.post('/api/products', {
      barcode: '3000000000012', name: 'Shoe', purchasePrice: 800, sellingPrice: 1950, stock: 0,
      variants: [
        { size: '39', color: 'blue', stock: 2 },
        { size: '40', color: 'red', stock: 1 },
      ],
    })).data;
    const shoeUnits = (await admin.get(`/api/codes/units?productId=${shoe.id}`)).data;
    assert.equal(shoeUnits.total, 3, JSON.stringify(shoeUnits));
    const v39 = shoe.variants.find((v) => v.size === '39');
    const vUnit = shoeUnits.units.find((u) => u.variantId === v39.id);
    assert.ok(vUnit);
    const vScan = await admin.get(`/api/products/scan/${vUnit.code}`);
    assert.equal(vScan.data.variantId, v39.id);
    assert.equal(vScan.data.unitCode, vUnit.code);

    // Bulk entry auto-generates per row/variant.
    const bulk = await admin.post('/api/products/bulk', {
      rows: [
        { name: 'Cap', sellingPrice: 500, purchasePrice: 200, stock: 2, size: 'M', color: 'Black' },
        { name: 'Cap', sellingPrice: 500, purchasePrice: 200, stock: 3, size: 'L', color: 'Black' },
      ],
      batchKey: 'unit-qr-bulk-1',
    });
    assert.equal(bulk.status, 201, JSON.stringify(bulk.data));
    const capId = bulk.data.products[0].id;
    assert.equal((await admin.get(`/api/codes/units?productId=${capId}`)).data.total, 5);

    // Backfill: simulate legacy stock by manual generate shortfall —
    // raise stock via edit (auto-generates), then preview shows 0 missing;
    // damage one unit and reconcile reports it.
    const preview = (await admin.get('/api/codes/units/backfill-preview')).data;
    assert.equal(preview.missingTotal, 0, JSON.stringify(preview));
    const dmg = await admin.post(`/api/codes/units/${shoeUnits.units[0].id}/status`, { status: 'DAMAGED' });
    assert.equal(dmg.status, 200, JSON.stringify(dmg.data));
    const rec = (await admin.get('/api/codes/units/reconcile')).data;
    assert.equal(rec.byStatus.DAMAGED, 1);
    assert.ok(rec.mismatchCount >= 1, JSON.stringify(rec));

    // Print batch: one label per unit, QR payload = unit code.
    const avail = (await admin.get(`/api/codes/units?productId=${capId}&status=AVAILABLE`)).data.units;
    const print = await admin.post('/api/codes/units/print', { unitIds: avail.slice(0, 2).map((u) => u.id) });
    assert.equal(print.status, 201, JSON.stringify(print.data));
    assert.equal(print.data.labels, 2);
    const jobItems = print.data.job.items || [];
    assert.ok(jobItems.every((i) => i.qrPayload && avail.some((u) => u.code === i.qrPayload)), JSON.stringify(jobItems));

    // Cashier: Codes units admin-only, but POS scan still works.
    const mk = await admin.post('/api/auth/users', { name: 'Cashier', email: 'c@example.com', password: 'cashier-pass-1', role: 'cashier', permissions: [], confirmPassword: PW });
    assert.ok([200, 201].includes(mk.status), JSON.stringify(mk.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: 'cashier-pass-1' });
    assert.equal((await cashier.get('/api/codes/units')).status, 403);
    assert.equal((await cashier.post('/api/codes/units/backfill', {})).status, 403);
    const cashierScan = await cashier.get(`/api/products/scan/${avail[2].code}`);
    assert.equal(cashierScan.status, 200, JSON.stringify(cashierScan.data));
    assert.equal(cashierScan.data.unitCode, avail[2].code);
  } finally {
    srv.stop();
  }
});
