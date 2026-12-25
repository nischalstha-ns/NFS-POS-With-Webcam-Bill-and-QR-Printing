// Phase 3: size/color/custom variants — CRUD, sale with variant, stock
// movement, price override, return restock, and validation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { variantLabel, normalizeVariants } = require('../src/lib/variants');

const PW = 'correct-horse-battery';

test('variantLabel + normalizeVariants validation', () => {
  assert.equal(variantLabel({ size: 'L', color: 'Red' }), 'Size L · Red');
  assert.equal(variantLabel({ customName: 'Fabric', customValue: 'Cotton' }), 'Fabric: Cotton');
  assert.equal(variantLabel({}), null);
  assert.throws(() => normalizeVariants([{ stock: 1 }]), /size, a color, or a custom value/);
  assert.throws(() => normalizeVariants([{ size: 'L' }, { size: 'L' }]), /Duplicate variant/);
  assert.throws(() => normalizeVariants([{ size: 'L', barcode: 'X1' }, { size: 'M', barcode: 'X1' }]), /Duplicate variant barcode/);
  assert.throws(() => normalizeVariants([{ size: 'L', stock: -1 }]), /stock/);
});

test('variants: create, sell with variant, stock + price override, return restocks variant', async () => {
  const srv = await startServer(4193);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const s = await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha, Kathmandu' });
    assert.equal(s.status, 201, JSON.stringify(s.data));

    // Product with variants: product stock becomes the variant sum.
    const created = await admin.post('/api/products', {
      barcode: '1111111111111',
      name: 'Cotton T-Shirt',
      purchasePrice: 400,
      sellingPrice: 800,
      stock: 999, // ignored: variants define stock
      variants: [
        { size: 'M', color: 'Red', stock: 5, barcode: 'TS-M-RED' },
        { size: 'L', color: 'Red', stock: 3, sellingPrice: 900 },
        { size: 'L', color: 'Blue', customName: 'Fabric', customValue: 'Cotton', stock: 2 },
      ],
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.stock, 10, 'product stock = sum of variant stocks');
    assert.equal(created.data.variants.length, 3);
    const [mRed, lRed] = created.data.variants;

    // Selling without picking a variant is refused.
    const noVariant = await admin.post('/api/invoices', {
      items: [{ productId: created.data.id, quantity: 1 }],
      amountPaid: 800,
    });
    assert.equal(noVariant.status, 400, JSON.stringify(noVariant.data));

    // Variant barcode scan resolves product + variant.
    const scan = await admin.get('/api/products/scan/TS-M-RED');
    assert.equal(scan.status, 200, JSON.stringify(scan.data));
    assert.equal(scan.data.variantId, mRed.id);
    assert.equal(scan.data.variantLabel, 'Size M · Red');

    // Sell 2x L Red at the variant price override (900, not 800).
    const sale = await admin.post('/api/invoices', {
      items: [{ productId: created.data.id, variantId: lRed.id, quantity: 2 }],
      amountPaid: 1800,
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    assert.equal(sale.data.totalAmount, 1800);
    assert.equal(sale.data.items[0].variantId, lRed.id);
    assert.equal(sale.data.items[0].variantLabel, 'Size L · Red');

    // Stock: variant 3->1, product 10->8.
    const after = await admin.get('/api/products?q=Cotton');
    const prod = after.data.find((p) => p.id === created.data.id);
    assert.equal(prod.stock, 8);
    assert.equal(prod.variants.find((v) => v.id === lRed.id).stock, 1);

    // Overselling a variant is refused even though total stock covers it.
    const over = await admin.post('/api/invoices', {
      items: [{ productId: created.data.id, variantId: lRed.id, quantity: 2 }],
      amountPaid: 1800,
    });
    assert.equal(over.status, 409, JSON.stringify(over.data));

    // Return 1 on a new bill (exchange-style): variant restocks to 2.
    const ret = await admin.post('/api/invoices', {
      items: [],
      returns: [{ invoiceId: sale.data.id, items: [{ invoiceItemId: sale.data.items[0].id, quantity: 1 }] }],
      amountPaid: 0,
      confirmPassword: PW,
    });
    assert.equal(ret.status, 201, JSON.stringify(ret.data));
    const afterRet = await admin.get('/api/products?q=Cotton');
    const prod2 = afterRet.data.find((p) => p.id === created.data.id);
    assert.equal(prod2.variants.find((v) => v.id === lRed.id).stock, 2, 'variant restocked');
    assert.equal(prod2.stock, 9, 'product stock restocked');

    // Removing a sold variant via update is refused; editing stock works.
    const removeSold = await admin.put(`/api/products/${created.data.id}`, {
      variants: [{ id: mRed.id, size: 'M', color: 'Red', stock: 5, barcode: 'TS-M-RED' }],
    });
    assert.equal(removeSold.status, 409, JSON.stringify(removeSold.data));

    // Plain product (no variants) still sells exactly as before, and a
    // stray variantId on it is rejected.
    const plain = await admin.post('/api/products', {
      barcode: '2222222222222', name: 'Plain Cap', purchasePrice: 100, sellingPrice: 250, stock: 4,
    });
    assert.equal(plain.status, 201);
    assert.deepEqual(plain.data.variants, []);
    const stray = await admin.post('/api/invoices', {
      items: [{ productId: plain.data.id, variantId: mRed.id, quantity: 1 }],
      amountPaid: 250,
    });
    assert.equal(stray.status, 400);
    const plainSale = await admin.post('/api/invoices', {
      items: [{ productId: plain.data.id, quantity: 1 }],
      amountPaid: 250,
    });
    assert.equal(plainSale.status, 201, JSON.stringify(plainSale.data));
    assert.equal(plainSale.data.items[0].variantLabel, null);
  } finally {
    await srv.stop();
  }
});
