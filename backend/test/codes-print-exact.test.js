// Print Center exact selected count + bulk unit QR generate (2026-12-29).
// Selected N with copies must print exactly N labels — copies 0 prints
// none of that item, never silently 1.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';

test('print job labels = selected exactly; bulk generate returns ids; print selected exact', async () => {
  const srv = await startServer(4399);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'S', address1: 'a', currencyCode: 'NPR' });
    const p1 = (await admin.post('/api/products', { barcode: '111', name: 'A', purchasePrice: 10, sellingPrice: 20, stock: 50 })).data;
    const p2 = (await admin.post('/api/products', { barcode: '222', name: 'B', purchasePrice: 10, sellingPrice: 20, stock: 50 })).data;

    // 3 copies of A + 0 of B => exactly 3 labels, B excluded.
    const job = await admin.post('/api/codes/jobs', {
      output: 'pdf', mode: 'qr',
      items: [
        { productId: p1.id, copies: 3, barcode: false, qr: true },
        { productId: p2.id, copies: 0, barcode: false, qr: true },
      ],
    });
    assert.equal(job.status, 201, JSON.stringify(job.data));
    const jobData = job.data.job ?? job.data;
    assert.equal(jobData.totalLabels, 3, 'exactly selected labels');
    assert.equal(jobData.totalItems, 1, 'zero-copy item excluded');

    // All zero => clear 400, no job.
    const zero = await admin.post('/api/codes/jobs', {
      output: 'pdf', mode: 'qr', items: [{ productId: p1.id, copies: 0, barcode: false, qr: true }],
    });
    assert.equal(zero.status, 400);

    // Bulk generate 7 unit QRs, ids returned for auto-select.
    const gen = await admin.post('/api/codes/units/generate', { productId: p1.id, quantity: 7 });
    assert.equal(gen.status, 201, JSON.stringify(gen.data));
    assert.equal(gen.data.generated, 7);
    assert.equal(gen.data.unitIds.length, 7);
    assert.equal(new Set(gen.data.codes).size, 7, 'unique codes');

    // Print exactly the selected 4 of them.
    const print = await admin.post('/api/codes/units/print', { unitIds: gen.data.unitIds.slice(0, 4) });
    assert.equal(print.status, 201, JSON.stringify(print.data));
    assert.equal(print.data.labels, 4, 'exactly selected unit labels');
    assert.equal(print.data.job.totalLabels, 4);
  } finally {
    srv.stop();
  }
});
