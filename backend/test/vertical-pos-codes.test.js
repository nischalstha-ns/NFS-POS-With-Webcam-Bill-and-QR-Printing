// Cluster C vertical audit (AUDIT_REPORTS/40c) regression tests:
// - pricing: line totals sum to the bill total; loyalty never over-burns
// - checkoutKey/externalRef reuse with a different cart is a 409, not a
//   silent return of the original invoice
// - codes list sort=lastPrintedAt works past 1000 code entries (P2029)
// - codes job transitions stay sequential-correct after the CAS change
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { computeSale, round2 } = require('../src/lib/pricing');

const PW = 'correct-horse-battery';

test('pricing: prorated line totals sum to subtotal - discount (property)', () => {
  // Deterministic pseudo-random carts (seeded LCG, no flake).
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let trial = 0; trial < 3000; trial++) {
    const n = 2 + Math.floor(rnd() * 5);
    const lines = Array.from({ length: n }, (_, i) => ({
      product: { id: i + 1, name: `P${i}`, sellingPrice: Math.round(rnd() * 100000) / 100, taxRate: 0 },
      quantity: 1 + Math.floor(rnd() * 3),
      ...(rnd() < 0.4 ? { discountType: 'percent', discountValue: Math.round(rnd() * 3000) / 100 } : {}),
    }));
    const s = computeSale(lines, {
      discountType: 'percent',
      discountValue: Math.round(rnd() * 5000) / 100,
      settings: {},
    });
    const lineSum = round2(s.items.reduce((a, x) => a + x.total, 0));
    assert.equal(lineSum, round2(s.subtotal - s.discountAmount), `trial ${trial}`);
    assert.equal(lineSum, s.totalAmount, `trial ${trial} total`);
    for (const it of s.items) assert.ok(it.total >= 0, `trial ${trial} negative line`);
  }
});

test('pricing: loyalty redemption capped at points the discount needs', () => {
  const line = [{ product: { id: 1, name: 'A', sellingPrice: 100, taxRate: 0 }, quantity: 1 }];
  const settings = { loyaltyEnabled: true, pointValue: 10, pointsPerUnit: 0 };
  const over = computeSale(line, { pointsRedeemed: 100, settings });
  assert.equal(over.loyaltyDiscount, 100);
  assert.equal(over.pointsRedeemed, 10, 'only 10 points burned for a Rs.100 discount');
  assert.equal(over.totalAmount, 0);

  const partial = computeSale(
    [{ product: { id: 1, name: 'A', sellingPrice: 105, taxRate: 0 }, quantity: 1 }],
    { pointsRedeemed: 100, settings }
  );
  assert.equal(partial.pointsRedeemed, 11);
  assert.equal(partial.loyaltyDiscount, 105);

  const zeroValue = computeSale(line, {
    pointsRedeemed: 50,
    settings: { loyaltyEnabled: true, pointValue: 0, pointsPerUnit: 0 },
  });
  assert.equal(zeroValue.pointsRedeemed, 0, 'no points burned when a point is worth nothing');
  assert.equal(zeroValue.loyaltyDiscount, 0);
  assert.equal(zeroValue.totalAmount, 100);
});

test('vertical: checkoutKey mismatch 409, codes scale, job transitions', async () => {
  const srv = await startServer(4199);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    const mk = async (barcode, name, price) => {
      const r = await admin.post('/api/products', { barcode, name, purchasePrice: price / 2, sellingPrice: price, stock: 50 });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const widget = await mk('890000000201', 'Widget', 1000);
    const gadget = await mk('890000000202', 'Gadget', 500);

    // Same key + same cart: original invoice (idempotent retry).
    const first = await admin.post('/api/invoices', {
      items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1000, checkoutKey: 'vertical-key-1',
    });
    assert.equal(first.status, 201, JSON.stringify(first.data));
    const retry = await admin.post('/api/invoices', {
      items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1000, checkoutKey: 'vertical-key-1',
    });
    assert.equal(retry.status, 201);
    assert.equal(retry.data.id, first.data.id);

    // Same key + different cart: loud 409, nothing billed, stock untouched.
    const before = (await admin.get('/api/invoices')).data.length;
    const mismatch = await admin.post('/api/invoices', {
      items: [{ productId: gadget.id, quantity: 5 }], amountPaid: 2500, checkoutKey: 'vertical-key-1',
    });
    assert.equal(mismatch.status, 409, JSON.stringify(mismatch.data));
    assert.match(mismatch.data.error, /different bill/);
    assert.equal((await admin.get('/api/invoices')).data.length, before);

    // Codes job transitions remain sequential-correct (pause/resume/cancel).
    const job = await admin.post('/api/codes/jobs', {
      idempotencyKey: 'vertical-job-1', mode: 'barcode', output: 'pdf',
      layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30 },
      items: [{ productId: widget.id, copies: 1 }],
    });
    assert.equal(job.status, 201, JSON.stringify(job.data));
    const jid = job.data.job.id;
    assert.equal((await admin.post(`/api/codes/jobs/${jid}/pause`, {})).data.job.status, 'PAUSED');
    assert.equal((await admin.post(`/api/codes/jobs/${jid}/pause`, {})).status, 409);
    assert.equal((await admin.post(`/api/codes/jobs/${jid}/resume`, {})).data.job.status, 'READY');
    assert.equal((await admin.post(`/api/codes/jobs/${jid}/cancel`, {})).data.job.status, 'CANCELLED');
    assert.equal((await admin.post(`/api/codes/jobs/${jid}/resume`, {})).status, 409);

    // Scale: 1200 more NFS products seeded directly; codes list sorted by
    // lastPrintedAt must not blow the query-parameter limit (P2029).
    const Database = require('better-sqlite3');
    const db = new Database(srv.dbPath);
    const ins = db.prepare(
      `INSERT INTO Product (nfsCode, barcode, sku, name, category, purchasePrice, sellingPrice, taxRate, discountValue, stock, trackSerial, warrantyMonths, reorderPoint, createdAt, updatedAt)
       VALUES (?,?,?,?,?,100,200,0,0,10,0,0,0,datetime('now'),datetime('now'))`
    );
    db.transaction(() => {
      for (let i = 0; i < 1200; i++) ins.run(`NFS-${20000 + i}`, `SCALE-${i}`, `SCALE-SKU-${i}`, `Scale Product ${i}`, 'Scale');
    })();
    db.close();
    const overview = await admin.get('/api/codes/overview');
    assert.equal(overview.status, 200, JSON.stringify(overview.data).slice(0, 200));
    const list = await admin.get('/api/codes/list?sort=lastPrintedAt&pageSize=5');
    assert.equal(list.status, 200, JSON.stringify(list.data).slice(0, 300));
    assert.ok(list.data.total >= 1200);
  } finally {
    srv.stop();
  }
});
