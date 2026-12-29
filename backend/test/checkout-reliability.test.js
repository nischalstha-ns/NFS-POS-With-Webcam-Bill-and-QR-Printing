// Checkout reliability (BUG-007..020): duplicate sales under concurrency,
// variant oversell, payment/split math, atomicity, invalid qty/discounts,
// duplicate invoice numbers, return calc + duplicate refund, gateway
// honesty (static QR = cashier-confirmed, disabled method rejected),
// empty-cart rejection. One server, sequential scenarios.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';

test('checkout reliability: duplicates, oversell, atomicity, returns', async () => {
  const srv = await startServer(0);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });

    const mk = async (body) => {
      const r = await admin.post('/api/products', { purchasePrice: 100, stock: 100, ...body });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const productOf = async (id) => (await admin.get('/api/products?limit=5000')).data.find((p) => p.id === id);
    const invoiceCount = async () => (await admin.get('/api/invoices')).data.length;
    const sell = (body) => admin.post('/api/invoices', body);

    const widget = await mk({ barcode: '890000000101', name: 'Widget', sellingPrice: 1000, stock: 50 });
    const scarce = await mk({
      barcode: '890000000102', name: 'Scarce Kurta', sellingPrice: 2000, stock: 6,
      variants: [
        { size: 'M', color: 'Red', stock: 1 },
        { size: 'L', color: 'Red', stock: 5 },
      ],
    });
    const [varM, varL] = scarce.variants;

    // BUG-007: parallel duplicate submits (Enter/click/retry storm) with one
    // checkoutKey -> exactly one invoice, stock deducted once, same id back.
    const beforeDup = await invoiceCount();
    const dupBody = { items: [{ productId: widget.id, quantity: 2 }], amountPaid: 2000, checkoutKey: 'reliability-dup-1' };
    const dups = await Promise.all(Array.from({ length: 5 }, () => sell(dupBody)));
    assert.ok(dups.every((r) => r.status === 201), JSON.stringify(dups.map((r) => r.status)));
    assert.equal(new Set(dups.map((r) => r.data.id)).size, 1, 'all retries return the original invoice');
    assert.equal(await invoiceCount(), beforeDup + 1);
    assert.equal((await productOf(widget.id)).stock, 48, 'stock deducted once');

    // Same key, different bill -> loud 409, never a silent wrong invoice.
    const keyReuse = await sell({ items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1000, checkoutKey: 'reliability-dup-1' });
    assert.equal(keyReuse.status, 409);

    // BUG-008/016: concurrent sales of the last variant unit -> one wins,
    // the other is refused; variant + product stock move exactly once and
    // the sibling variant is untouched.
    const race = await Promise.all([
      sell({ items: [{ productId: scarce.id, variantId: varM.id, quantity: 1 }], amountPaid: 2000, checkoutKey: 'reliability-race-a' }),
      sell({ items: [{ productId: scarce.id, variantId: varM.id, quantity: 1 }], amountPaid: 2000, checkoutKey: 'reliability-race-b' }),
    ]);
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 409], JSON.stringify(race.map((r) => r.data)));
    const scarceAfter = await productOf(scarce.id);
    assert.equal(scarceAfter.variants.find((v) => v.id === varM.id).stock, 0);
    assert.equal(scarceAfter.variants.find((v) => v.id === varL.id).stock, 5, 'sibling variant untouched');
    assert.equal(scarceAfter.stock, 5, 'product stock decremented once');

    // Duplicate lines of one product are aggregated before the stock check.
    const aggregated = await sell({
      items: [
        { productId: scarce.id, variantId: varL.id, quantity: 3 },
        { productId: scarce.id, variantId: varL.id, quantity: 3 },
      ],
      amountPaid: 12000,
    });
    assert.equal(aggregated.status, 409, '3+3 against variant stock 5 must not oversell');

    // BUG-009: cash over-tender -> change exact, amountPaid capped at total.
    const change = await sell({ items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1500 });
    assert.equal(change.status, 201);
    assert.equal(change.data.changeDue, 500);
    assert.equal(change.data.amountPaid, 1000);

    // BUG-010: split mismatch — non-cash overpay rejected; short split with
    // no customer cannot silently become due; nothing billed either way.
    const beforeSplit = await invoiceCount();
    const splitOver = await sell({ items: [{ productId: widget.id, quantity: 1 }], payments: [{ method: 'CARD', amount: 1001 }] });
    assert.equal(splitOver.status, 400);
    const splitShort = await sell({ items: [{ productId: widget.id, quantity: 1 }], payments: [{ method: 'CASH', amount: 400 }] });
    assert.equal(splitShort.status, 400, 'shortfall needs a customer for due');
    assert.equal(await invoiceCount(), beforeSplit);

    // BUG-011: atomicity — a bill whose return line is invalid rolls back
    // the sale lines too: no invoice, no stock movement.
    const orig = await sell({ items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1000 });
    assert.equal(orig.status, 201);
    const stockBeforeAtomic = (await productOf(widget.id)).stock;
    const countBeforeAtomic = await invoiceCount();
    const atomic = await sell({
      confirmPassword: PW,
      items: [{ productId: widget.id, quantity: 3 }],
      returns: [{ invoiceId: orig.data.id, items: [{ invoiceItemId: orig.data.items[0].id, quantity: 5 }] }],
      amountPaid: 3000,
    });
    assert.equal(atomic.status, 409);
    assert.equal((await productOf(widget.id)).stock, stockBeforeAtomic, 'sale stock not deducted on rollback');
    assert.equal(await invoiceCount(), countBeforeAtomic, 'no partial invoice');

    // BUG-014: invalid quantities rejected; fractional (scale) qty allowed.
    for (const quantity of [0, -1, 1.2345, '2', null, 1000001]) {
      const r = await sell({ items: [{ productId: widget.id, quantity }], amountPaid: 1000 });
      assert.equal(r.status, 400, `quantity ${JSON.stringify(quantity)} must be rejected`);
    }
    const fractional = await sell({ items: [{ productId: widget.id, quantity: 0.5 }], amountPaid: 500 });
    assert.equal(fractional.status, 201);
    assert.equal(fractional.data.totalAmount, 500);

    // BUG-015: excessive percent discounts are invalid input (not silently
    // capped); negative rejected; amount discount can never take the total
    // below zero.
    for (const body of [
      { items: [{ productId: widget.id, quantity: 1 }], discountType: 'percent', discountValue: 150, amountPaid: 0 },
      { items: [{ productId: widget.id, quantity: 1, discountType: 'percent', discountValue: 101 }], amountPaid: 0 },
      { items: [{ productId: widget.id, quantity: 1 }], discountType: 'percent', discountValue: -5, amountPaid: 1000 },
      { items: [{ productId: widget.id, quantity: 1, discountType: 'amount', discountValue: -5 }], amountPaid: 1000 },
    ]) {
      const r = await sell(body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    const freeBill = await sell({ items: [{ productId: widget.id, quantity: 1 }], discountType: 'amount', discountValue: 99999, amountPaid: 0 });
    assert.equal(freeBill.status, 201);
    assert.equal(freeBill.data.totalAmount, 0, 'amount discount capped at subtotal, never negative');
    assert.equal(freeBill.data.discountAmount, 1000);

    // BUG-017: concurrent distinct sales never share an invoice number.
    const parallel = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        sell({ items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1000, checkoutKey: `reliability-num-${i}` })
      )
    );
    assert.ok(parallel.every((r) => r.status === 201), JSON.stringify(parallel.map((r) => r.status)));
    assert.equal(new Set(parallel.map((r) => r.data.invoiceNumber)).size, 8, 'invoice numbers unique under concurrency');

    // BUG-018: return refund prorates the discounted line total; the same
    // unit cannot be refunded twice, sequentially or concurrently.
    const discounted = await sell({
      items: [{ productId: widget.id, quantity: 2, discountType: 'percent', discountValue: 10 }],
      amountPaid: 1800,
    });
    assert.equal(discounted.status, 201);
    const line = discounted.data.items[0];
    const ret1 = await admin.post('/api/returns', {
      invoiceId: discounted.data.id, confirmPassword: PW,
      items: [{ invoiceItemId: line.id, quantity: 1 }],
    });
    assert.equal(ret1.status, 201, JSON.stringify(ret1.data));
    assert.equal(ret1.data.totalRefund, 900, 'refund = discounted line total / qty');
    const ret2 = await admin.post('/api/returns', {
      invoiceId: discounted.data.id, confirmPassword: PW,
      items: [{ invoiceItemId: line.id, quantity: 1 }],
    });
    assert.equal(ret2.status, 201);
    const ret3 = await admin.post('/api/returns', {
      invoiceId: discounted.data.id, confirmPassword: PW,
      items: [{ invoiceItemId: line.id, quantity: 1 }],
    });
    assert.equal(ret3.status, 409, 'third return of a 2-unit line refused');

    const single = await sell({ items: [{ productId: widget.id, quantity: 1 }], amountPaid: 1000 });
    const stockBeforeRetRace = (await productOf(widget.id)).stock;
    const retRace = await Promise.all([
      admin.post('/api/returns', { invoiceId: single.data.id, confirmPassword: PW, items: [{ invoiceItemId: single.data.items[0].id, quantity: 1 }] }),
      admin.post('/api/returns', { invoiceId: single.data.id, confirmPassword: PW, items: [{ invoiceItemId: single.data.items[0].id, quantity: 1 }] }),
    ]);
    assert.deepEqual(retRace.map((r) => r.status).sort(), [201, 409], 'concurrent duplicate refund: one wins');
    assert.equal((await productOf(widget.id)).stock, stockBeforeRetRace + 1, 'restocked once');

    // BUG-019: gateway honesty — a Nepal method the admin never enabled
    // cannot be recorded; once enabled it records as cashier-confirmed
    // tender with no fabricated gateway verification fields.
    const disabled = await sell({ items: [{ productId: widget.id, quantity: 1 }], paymentMethod: 'ESEWA', amountPaid: 0 });
    assert.equal(disabled.status, 400, 'disabled eSewa must be rejected');
    await admin.put('/api/settings', { esewaEnabled: true, esewaLabel: 'eSewa', esewaAccountId: '9800000000', confirmPassword: PW });
    const esewa = await sell({ items: [{ productId: widget.id, quantity: 1 }], paymentMethod: 'ESEWA', amountPaid: 0 });
    assert.equal(esewa.status, 201, JSON.stringify(esewa.data));
    assert.equal(esewa.data.paymentMethod, 'ESEWA');
    assert.equal(esewa.data.amountPaid, 1000);
    assert.ok(!('gatewayStatus' in esewa.data) && !('gatewayVerified' in esewa.data), 'no fake gateway state');

    // BUG-020 (server half): an empty bill is rejected outright.
    const empty = await sell({ items: [], amountPaid: 0 });
    assert.equal(empty.status, 400);
    const emptyNoItems = await sell({ amountPaid: 0 });
    assert.equal(emptyNoItems.status, 400);
  } finally {
    await srv.stop();
  }
});
