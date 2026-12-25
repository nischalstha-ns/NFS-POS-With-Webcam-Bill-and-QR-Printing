// Regression: "Stock is not working in the inventory while updating".
// The product form always sent `variants: []` for plain products and
// syncVariants overwrote Product.stock with the (zero) variant sum, so
// every stock create/edit from Inventory silently became 0. Also covers
// stock-only adjusts on variant products (must not desync) and removing
// all variants (stock must survive).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';

test('stock update: plain, variant, adjust, and variant-removal paths', async () => {
  const srv = await startServer(4197);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const s = await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha, Kathmandu' });
    assert.equal(s.status, 201, JSON.stringify(s.data));

    // Plain product, product-form payload shape (variants: []).
    let r = await admin.post('/api/products', {
      barcode: 'PLAIN-1', name: 'Plain Shoes', purchasePrice: 100, sellingPrice: 200, stock: 50, variants: [],
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.stock, 50, 'create stock must not be wiped by empty variants');
    const plainId = r.data.id;

    r = await admin.put(`/api/products/${plainId}`, {
      barcode: 'PLAIN-1', name: 'Plain Shoes', purchasePrice: 100, sellingPrice: 200, stock: 80, variants: [],
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.stock, 80, 'edit stock must stick');

    // Inventory quick adjust payload ({ stock } only).
    r = await admin.put(`/api/products/${plainId}`, { stock: 33 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.stock, 33);

    // Variant product: total is the variant sum.
    r = await admin.post('/api/products', {
      barcode: 'VAR-1', name: 'Shirt', purchasePrice: 100, sellingPrice: 200, stock: 0,
      variants: [
        { size: 'M', color: 'Red', stock: 10 },
        { size: 'L', color: 'Red', stock: 5 },
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.stock, 15);
    const varId = r.data.id;
    const [mId, lId] = r.data.variants.map((v) => v.id);

    // Editing variant stocks updates the total.
    r = await admin.put(`/api/products/${varId}`, {
      variants: [
        { id: mId, size: 'M', color: 'Red', stock: 20 },
        { id: lId, size: 'L', color: 'Red', stock: 7 },
      ],
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.stock, 27);

    // Stock-only adjust on a variant product is refused, not desynced.
    r = await admin.put(`/api/products/${varId}`, { stock: 99 });
    assert.equal(r.status, 409, JSON.stringify(r.data));
    r = await admin.get('/api/products?q=Shirt');
    assert.equal(r.data[0].stock, 27, 'refused adjust must leave stock unchanged');
    assert.deepEqual(r.data[0].variants.map((v) => v.stock), [20, 7]);

    // Removing all variants keeps the payload stock (plain product again).
    r = await admin.put(`/api/products/${varId}`, { stock: 40, variants: [] });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.stock, 40);
    assert.deepEqual(r.data.variants, []);

    // ...and plain stock edits work again afterwards.
    r = await admin.put(`/api/products/${varId}`, { stock: 41 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.stock, 41);
  } finally {
    srv.stop();
  }
});
