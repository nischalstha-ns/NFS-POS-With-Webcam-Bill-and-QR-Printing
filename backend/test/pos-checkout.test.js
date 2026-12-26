// Smart POS Checkout backend: idempotency key, split tender, per-item
// discount, ranked pos-search, NFS/QR scan resolution.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { computeSale } = require('../src/lib/pricing');
const { allocateTender, normalizePayments } = require('../src/lib/settlement');
const { rankProducts, parseScanPayload, levenshtein } = require('../src/lib/posSearch');

const PW = 'correct-horse-battery';

// ---------- pure unit: pricing ----------
test('pricing: item discount then cart discount prorated; backward compatible without item discounts', () => {
  const a = { id: 1, name: 'A', sellingPrice: 1000, taxRate: 0 };
  const b = { id: 2, name: 'B', sellingPrice: 500, taxRate: 0 };
  const r = computeSale(
    [
      { product: a, quantity: 2, discountType: 'percent', discountValue: 10 },
      { product: b, quantity: 1, discountType: 'amount', discountValue: 9999 }, // capped at line base
    ],
    { discountType: 'percent', discountValue: 10, settings: {} }
  );
  assert.equal(r.subtotal, 2500);
  assert.equal(r.itemDiscountAmount, 700); // 200 + 500 (capped)
  assert.equal(r.cartDiscountAmount, 180); // 10% of post-item 1800
  assert.equal(r.discountAmount, 880);
  assert.equal(r.totalAmount, 1620);
  assert.equal(r.items[0].total, 1620);
  assert.equal(r.items[1].total, 0);

  // No item discounts: exactly the pre-existing math.
  const plain = computeSale([{ product: a, quantity: 1 }], { discountType: 'amount', discountValue: 100, settings: {} });
  assert.equal(plain.discountAmount, 100);
  assert.equal(plain.itemDiscountAmount, 0);
  assert.equal(plain.totalAmount, 900);
  assert.equal(plain.items[0].total, 900);
});

// ---------- pure unit: settlement ----------
test('settlement: split tender exact, cash change, non-cash cap, shortfall due, refund rejection', () => {
  assert.deepEqual(normalizePayments([{ method: 'CASH', amount: 100 }, { method: 'CASH', amount: 50 }, { method: 'ESEWA', amount: 0 }]), [
    { method: 'CASH', amount: 150 },
  ]);
  const exact = allocateTender({ payable: 1000, grossRefund: 0, duePaidIntent: 0, payments: [{ method: 'ESEWA', amount: 600 }, { method: 'CASH', amount: 400 }] });
  assert.equal(exact.amountPaid, 1000);
  assert.equal(exact.changeDue, 0);
  assert.deepEqual(exact.appliedPayments, [{ method: 'ESEWA', amount: 600 }, { method: 'CASH', amount: 400 }]);

  const over = allocateTender({ payable: 1000, grossRefund: 0, duePaidIntent: 0, payments: [{ method: 'CARD', amount: 600 }, { method: 'CASH', amount: 500 }] });
  assert.equal(over.changeDue, 100); // only from cash over-tender
  assert.deepEqual(over.appliedPayments, [{ method: 'CARD', amount: 600 }, { method: 'CASH', amount: 400 }]);

  // Non-cash may cover payable + old-due intent, but no more.
  const withDue = allocateTender({ payable: 1000, grossRefund: 0, duePaidIntent: 200, payments: [{ method: 'CARD', amount: 1200 }] });
  assert.equal(withDue.previousDuePaid, 200);
  assert.throws(
    () => allocateTender({ payable: 1000, grossRefund: 0, duePaidIntent: 0, payments: [{ method: 'ESEWA', amount: 1001 }] }),
    (e) => e.status === 400
  );
  const short = allocateTender({ payable: 1000, grossRefund: 0, duePaidIntent: 0, payments: [{ method: 'ESEWA', amount: 300 }, { method: 'CASH', amount: 200 }] });
  assert.equal(short.amountPaid, 500);
  assert.equal(short.dueAmount, 500);
  assert.throws(
    () => allocateTender({ payable: 0, grossRefund: 50, duePaidIntent: 0, payments: [{ method: 'ESEWA', amount: 10 }, { method: 'CASH', amount: 10 }] }),
    /split payment not available on refund bills/
  );
});

// ---------- pure unit: posSearch ----------
test('posSearch: ranking order, variant pin, typo, QR payload parsing', () => {
  const products = [
    { id: 1, name: 'Red Running Shoes', barcode: '111', sku: 'SHOE-42', nfsCode: 'NFS-001', category: 'Footwear', variants: [{ id: 11, size: '42', color: 'Red' }, { id: 12, size: '43', color: 'Blue' }] },
    { id: 2, name: 'Shoes Polish', barcode: '222', sku: 'POL-1', nfsCode: 'NFS-002', category: 'Care', variants: [] },
    { id: 3, name: 'Blue Cap', barcode: '333', sku: 'CAP-1', nfsCode: 'NFS-003', category: 'Apparel', variants: [] },
  ];
  assert.equal(rankProducts(products, '111')[0].matchKind, 'barcode');
  assert.equal(rankProducts(products, 'shoe-42')[0].matchKind, 'sku');
  assert.equal(rankProducts(products, 'nfs-001')[0].matchKind, 'nfs');
  assert.equal(rankProducts(products, '3')[0].matchKind, 'id');
  assert.equal(rankProducts(products, 'blue cap')[0].matchKind, 'name');
  const shoes = rankProducts(products, 'shoes');
  assert.deepEqual(shoes.map((r) => r.product.id), [2, 1]); // name-prefix before partial
  assert.deepEqual(shoes.map((r) => r.matchKind), ['name-prefix', 'partial']);
  const blue = rankProducts(products, 'blue');
  assert.deepEqual(blue.map((r) => r.product.id), [3, 1]); // name partial before variant attribute
  assert.equal(blue[1].matchKind, 'attribute');
  assert.equal(blue[1].variantId, 12); // exactly one variant matches
  assert.equal(rankProducts(products, 'footwear')[0].matchKind, 'attribute');
  assert.ok(rankProducts(products, 'shose').every((r) => r.matchKind === 'typo'));
  assert.equal(levenshtein('shose', 'shoes'), 2);

  assert.deepEqual(parseScanPayload('nfs-007'), { nfsCode: 'NFS-007' });
  assert.deepEqual(parseScanPayload('{"nfs":"NFS-001"}'), { nfsCode: 'NFS-001' });
  assert.deepEqual(parseScanPayload('{"productId":42}'), { productId: 42 });
  assert.deepEqual(parseScanPayload('https://shop.example/p?nfs=nfs-009'), { nfsCode: 'NFS-009' });
  assert.deepEqual(parseScanPayload('https://shop.example/p?productId=7'), { productId: 7 });
  assert.deepEqual(parseScanPayload('8901234567890'), {});
});

// ---------- API ----------
test('pos checkout API: idempotency, split, item discount, search, scan', async () => {
  const srv = await startServer(4197);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha', esewaEnabled: true });

    const mk = async (body) => {
      const r = await admin.post('/api/products', { purchasePrice: 100, stock: 100, ...body });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const shoes = await mk({
      barcode: '890000000001', sku: 'SHOE-42', name: 'Red Running Shoes', category: 'Footwear', sellingPrice: 2000,
      variants: [
        { size: '42', color: 'Red', stock: 10, barcode: 'SHOE-42-RED' },
        { size: '43', color: 'Blue', stock: 10 },
      ],
    });
    const polish = await mk({ barcode: '890000000002', sku: 'POL-1', name: 'Shoes Polish', category: 'Care', sellingPrice: 300 });
    const cap = await mk({ barcode: '890000000003', sku: 'CAP-1', name: 'Blue Cap', category: 'Apparel', sellingPrice: 500 });
    const widget = await mk({ barcode: '890000000004', sku: 'WID-1', name: 'Widget', category: 'Tools', sellingPrice: 1000 });
    const gadget = await mk({ barcode: '890000000005', sku: 'GAD-1', name: 'Gadget', category: 'Tools', sellingPrice: 500 });
    assert.ok(shoes.nfsCode, 'admin sees NFS code');

    const sell = async (body, expect = 201) => {
      const r = await admin.post('/api/invoices', body);
      assert.equal(r.status, expect, JSON.stringify(r.data));
      return r.data;
    };
    const stockOf = async (id) => (await admin.get('/api/products')).data.find((p) => p.id === id).stock;

    // --- idempotent checkoutKey ---
    const before = (await admin.get('/api/invoices')).data.length;
    const first = await sell({ items: [{ productId: widget.id, quantity: 2 }], amountPaid: 2000, checkoutKey: 'pos-test-key-1' });
    const retry = await sell({ items: [{ productId: widget.id, quantity: 2 }], amountPaid: 2000, checkoutKey: 'pos-test-key-1' });
    assert.equal(retry.id, first.id, 'same checkoutKey returns original invoice');
    assert.equal((await admin.get('/api/invoices')).data.length, before + 1, 'one invoice only');
    assert.equal(await stockOf(widget.id), 98, 'stock deducted once');
    assert.equal(first.checkoutKey, 'pos-test-key-1');
    assert.deepEqual(first.payments.map((p) => [p.method, p.amount]), [['CASH', 2000]], 'single-method sale records one payment row');
    const badKey = await admin.post('/api/invoices', { items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1000, checkoutKey: 'short' });
    assert.equal(badKey.status, 400);

    // --- split payment: exact, cash over-tender, dedupe ---
    const splitExact = await sell({
      items: [{ productId: widget.id, quantity: 1 }],
      payments: [{ method: 'ESEWA', amount: 600 }, { method: 'CASH', amount: 400 }],
    });
    assert.equal(splitExact.paymentMethod, 'SPLIT');
    assert.equal(splitExact.amountPaid, 1000);
    assert.equal(splitExact.changeDue, 0);
    assert.deepEqual(splitExact.payments.map((p) => [p.method, p.amount]), [['ESEWA', 600], ['CASH', 400]]);

    const splitOver = await sell({
      items: [{ productId: gadget.id, quantity: 2 }],
      payments: [{ method: 'CARD', amount: 600 }, { method: 'CASH', amount: 500 }],
    });
    assert.equal(splitOver.changeDue, 100);
    assert.deepEqual(splitOver.payments.map((p) => [p.method, p.amount]), [['CARD', 600], ['CASH', 400]], 'cash row is net of change');

    const deduped = await sell({
      items: [{ productId: widget.id, quantity: 1 }],
      payments: [{ method: 'CASH', amount: 300 }, { method: 'CASH', amount: 200 }, { method: 'ESEWA', amount: 500 }],
    });
    assert.equal(deduped.paymentMethod, 'SPLIT');
    assert.deepEqual(deduped.payments.map((p) => [p.method, p.amount]), [['CASH', 500], ['ESEWA', 500]]);

    // Non-cash overpay rejected; nothing billed.
    const overpay = await admin.post('/api/invoices', {
      items: [{ productId: widget.id, quantity: 1 }],
      payments: [{ method: 'ESEWA', amount: 1001 }],
    });
    assert.equal(overpay.status, 400, JSON.stringify(overpay.data));

    // Split shortfall becomes due (customer required, as today).
    const short = await sell({
      customerName: 'Sita', customerPhone: '9800000001',
      items: [{ productId: widget.id, quantity: 1 }],
      payments: [{ method: 'ESEWA', amount: 300 }, { method: 'CASH', amount: 200 }],
    });
    assert.equal(short.amountPaid, 500);
    assert.equal(short.dueAmount, 500);
    assert.equal((await admin.get('/api/customers/phone/9800000001')).data.totalDue, 500);

    // Split on a refund bill is rejected.
    const orig = await sell({ items: [{ productId: gadget.id, quantity: 1 }], amountPaid: 500 });
    const refundSplit = await admin.post('/api/invoices', {
      confirmPassword: PW,
      items: [],
      returns: [{ invoiceId: orig.id, items: [{ invoiceItemId: orig.items[0].id, quantity: 1 }] }],
      payments: [{ method: 'ESEWA', amount: 10 }, { method: 'CASH', amount: 10 }],
    });
    assert.equal(refundSplit.status, 400, JSON.stringify(refundSplit.data));
    assert.match(refundSplit.data.error, /split payment not available on refund bills/);

    // --- per-item discount totals ---
    const discounted = await sell({
      items: [
        { productId: widget.id, quantity: 2, discountType: 'percent', discountValue: 10 },
        { productId: gadget.id, quantity: 1, discountType: 'amount', discountValue: 100 },
      ],
      discountType: 'percent', discountValue: 10,
      amountPaid: 1980,
    });
    assert.equal(discounted.subtotal, 2500);
    assert.equal(discounted.discountAmount, 520); // item 300 + cart 220 (10% of 2200)
    assert.equal(discounted.totalAmount, 1980);
    assert.equal(discounted.items[0].total, 1620);
    assert.equal(discounted.items[1].total, 360);

    // --- discount permission cap includes item discounts ---
    const mkCashier = await admin.post('/api/auth/users', {
      name: 'Cash', email: 'c@example.com', password: 'cashier-pass-1', role: 'cashier',
      permissions: ['discount'], maxDiscountPercent: 10, confirmPassword: PW,
    });
    assert.equal(mkCashier.status, 201, JSON.stringify(mkCashier.data));
    const cashier = client(srv.base);
    assert.equal((await cashier.post('/api/auth/login', { email: 'c@example.com', password: 'cashier-pass-1' })).status, 200);
    const itemOver = await cashier.post('/api/invoices', {
      items: [{ productId: widget.id, quantity: 1, discountType: 'percent', discountValue: 15 }],
      amountPaid: 850,
    });
    assert.equal(itemOver.status, 403);
    assert.equal(itemOver.data.code, 'DISCOUNT_LIMIT');
    const combinedOver = await cashier.post('/api/invoices', {
      items: [{ productId: widget.id, quantity: 1, discountType: 'percent', discountValue: 5 }],
      discountType: 'percent', discountValue: 6, // 50 + 57 = 107 > 10% cap
      amountPaid: 893,
    });
    assert.equal(combinedOver.status, 403);
    const itemOk = await cashier.post('/api/invoices', {
      items: [{ productId: widget.id, quantity: 1, discountType: 'percent', discountValue: 10 }],
      amountPaid: 900,
    });
    assert.equal(itemOk.status, 201, JSON.stringify(itemOk.data));

    // --- pos-search ranking ---
    const search = async (q, c = admin) => {
      const r = await c.get(`/api/products/pos-search?q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data.results;
    };
    assert.equal((await search('890000000001'))[0].matchKind, 'barcode');
    assert.equal((await search('SHOE-42'))[0].matchKind, 'sku');
    const nfsHit = await search(shoes.nfsCode.toLowerCase());
    assert.equal(nfsHit[0].id, shoes.id);
    assert.equal(nfsHit[0].matchKind, 'nfs');
    assert.equal((await search(String(cap.id)))[0].matchKind, 'id');
    assert.equal((await search('blue cap'))[0].matchKind, 'name');
    const shoesResults = await search('shoes');
    assert.deepEqual(shoesResults.slice(0, 2).map((r) => r.id), [polish.id, shoes.id]);
    assert.deepEqual(shoesResults.slice(0, 2).map((r) => r.matchKind), ['name-prefix', 'partial']);
    const redShoes = await search('red shoes');
    assert.equal(redShoes[0].id, shoes.id);
    assert.equal(redShoes[0].variantId, shoes.variants[0].id);
    const blue = await search('blue');
    assert.deepEqual(blue.slice(0, 2).map((r) => r.id), [cap.id, shoes.id]);
    assert.equal(blue[1].matchKind, 'attribute');
    assert.equal(blue[1].variantId, shoes.variants[1].id);
    assert.equal((await search('footwear'))[0].matchKind, 'attribute');
    const typo = await search('shose');
    assert.ok(typo.length > 0 && typo.every((r) => r.matchKind === 'typo'), JSON.stringify(typo.map((r) => r.matchKind)));

    // NFS code resolves for a cashier but is stripped from the payload.
    const cashierNfs = await search(shoes.nfsCode, cashier);
    assert.equal(cashierNfs[0].id, shoes.id);
    assert.ok(!('nfsCode' in cashierNfs[0]), 'NFS stripped for non-admin');

    // Empty q: frequent + recent suggestions (widget sold most).
    const suggestions = await search('');
    assert.ok(suggestions.length > 0);
    assert.equal(suggestions[0].id, widget.id);
    assert.equal(suggestions[0].matchKind, 'frequent');
    assert.ok(suggestions.every((r) => ['frequent', 'recent'].includes(r.matchKind)));

    // --- scan: barcode order preserved, NFS + QR payloads resolve ---
    const scan = async (code) => admin.get(`/api/products/scan/${encodeURIComponent(code)}`);
    assert.equal((await scan('890000000004')).data.product.id, widget.id);
    assert.equal((await scan('SHOE-42-RED')).data.variantId, shoes.variants[0].id);
    assert.equal((await scan(shoes.nfsCode.toLowerCase())).data.product.id, shoes.id);
    assert.equal((await scan(JSON.stringify({ nfs: polish.nfsCode }))).data.product.id, polish.id);
    assert.equal((await scan(`https://shop.example/p?nfs=${cap.nfsCode}`)).data.product.id, cap.id);
    assert.equal((await scan(JSON.stringify({ productId: gadget.id }))).data.product.id, gadget.id);
    assert.equal((await scan('NOPE-404')).status, 404);
  } finally {
    await srv.stop();
  }
});
