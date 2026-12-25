// Phase 3: global search — every word, every section; cashier hiding.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';

test('global search: multi-word, variants, NFS admin-only, customers/invoices/suppliers', async () => {
  const srv = await startServer(4196);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' });
    await admin.post('/api/auth/users', {
      name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier', permissions: [], confirmPassword: PW,
    });
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });

    const shirt = await admin.post('/api/products', {
      barcode: '9000000000001', name: 'Cotton Shirt', category: 'Clothing',
      purchasePrice: 500, sellingPrice: 1000, stock: 0,
      variants: [
        { size: 'L', color: 'Red', stock: 3 },
        { size: 'M', color: 'Blue', stock: 2 },
      ],
    });
    assert.equal(shirt.status, 201, JSON.stringify(shirt.data));
    const nfsCode = shirt.data.nfsCode;
    await admin.post('/api/products', {
      barcode: '9000000000002', name: 'Leather Belt', category: 'Accessories',
      purchasePrice: 300, sellingPrice: 700, stock: 5,
    });
    // Sale creates a customer + invoice to find.
    const sale = await admin.post('/api/invoices', {
      customerName: 'Ram Bahadur', customerPhone: '9811111111',
      items: [{ productId: shirt.data.id, variantId: shirt.data.variants[0].id, quantity: 1 }],
      amountPaid: 1000,
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    const supplier = await admin.post('/api/purchasing/suppliers', { name: 'Himal Garments', phone: '9855555555' });
    assert.ok([200, 201].includes(supplier.status), JSON.stringify(supplier.data));

    const search = async (who, q) => {
      const r = await who.get(`/api/search?q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data;
    };

    // Multi-word across fields: "red shirt" = color + name.
    let r = await search(admin, 'red shirt');
    assert.equal(r.products.length, 1);
    assert.equal(r.products[0].name, 'Cotton Shirt');
    assert.equal(r.products[0].matchedVariants[0].label, 'Size L · Red');

    // Size-only and category words work too.
    r = await search(admin, 'blue');
    assert.equal(r.products.length, 1);
    r = await search(admin, 'clothing');
    assert.equal(r.products.length, 1);
    r = await search(admin, 'leather accessories');
    assert.equal(r.products.length, 1);
    assert.equal(r.products[0].name, 'Leather Belt');

    // NFS code: admin finds it, cashier does not (and never sees the field).
    r = await search(admin, nfsCode);
    assert.equal(r.products.length, 1);
    assert.equal(r.products[0].nfsCode, nfsCode);
    r = await search(cashier, nfsCode);
    assert.equal(r.products.length, 0, 'cashier cannot search by NFS code');
    r = await search(cashier, 'shirt');
    assert.equal(r.products.length, 1);
    assert.ok(!('nfsCode' in r.products[0]), 'nfsCode hidden from cashier');
    assert.ok(!('purchasePrice' in r.products[0]), 'purchasePrice hidden from cashier');

    // Customers, invoices (by number, customer, item/variant words), suppliers.
    r = await search(admin, 'ram');
    assert.equal(r.customers.length, 1);
    assert.ok(r.invoices.length >= 1);
    r = await search(admin, sale.data.invoiceNumber);
    assert.equal(r.invoices.length, 1);
    r = await search(admin, 'red');
    assert.ok(r.invoices.length >= 1, 'invoice found by variant label word');
    r = await search(admin, 'himal');
    assert.equal(r.suppliers.length, 1);

    // Too-short query returns empty groups, not everything.
    r = await search(admin, 'r');
    assert.deepEqual(r, { products: [], customers: [], invoices: [], suppliers: [] });
  } finally {
    await srv.stop();
  }
});
