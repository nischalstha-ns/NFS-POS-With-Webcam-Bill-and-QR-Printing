// Audit 66 HIGH: silent truncation past 2000 products / 500 customers /
// 1000 udharo rows. Seeds past every old cap and proves server
// page/limit/q (+filters) reaches the last row, totals are aggregates
// (never page sums), and legacy array callers get truncation headers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { parsePagination, pageEnvelope, parseIds } = require('../src/lib/pagination');

const PW = 'correct-horse-battery';

test('pagination helpers: envelope, clamps, legacy detection, ids', () => {
  assert.equal(parsePagination({}).paginated, false);
  assert.equal(parsePagination({ limit: '500' }).paginated, false); // legacy array callers
  assert.deepEqual(parsePagination({ page: '3', limit: '9999' }), {
    paginated: true, page: 3, limit: 200, offset: 400,
  });
  assert.equal(parsePagination({ page: '-2', limit: '0' }).page, 1);
  assert.deepEqual(pageEnvelope([1, 2], 5, { page: 2, limit: 2 }), {
    items: [1, 2], total: 5, page: 2, limit: 2, hasMore: true, totalPages: 3,
  });
  assert.equal(pageEnvelope([], 0, { page: 1, limit: 50 }).hasMore, false);
  assert.deepEqual(parseIds('3,1,3,x,-1,2'), [3, 1, 2]);
  assert.equal(parseIds(''), null);
});

test('pagination past old caps: products 2105, customers 505, udharo/dena aggregates', async () => {
  const srv = await startServer(4399);
  const { PrismaClient } = require('@prisma/client');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${srv.dbPath}` }) });
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });

    // 2105 products (> 2000 cap): last 105 low-stock, first 10 out of stock.
    const products = Array.from({ length: 2105 }, (_, i) => ({
      barcode: `PG${i}`,
      name: `Prod ${String(i).padStart(4, '0')}`,
      category: i % 2 ? 'OddCat' : 'EvenCat',
      purchasePrice: 10,
      sellingPrice: 20 + i,
      stock: i < 10 ? 0 : i >= 2000 ? 1 : 10,
    }));
    for (let i = 0; i < products.length; i += 500) {
      await prisma.product.createMany({ data: products.slice(i, i + 500) });
    }
    // 505 customers (> 500 cap): 250 owe Rs10, 255 are owed Rs5 dena.
    const customers = Array.from({ length: 505 }, (_, i) => ({
      name: `Cust ${String(i).padStart(4, '0')}`,
      phone: `98${String(10000000 + i)}`,
      totalDue: i < 250 ? 10 : 0,
      creditBalance: i >= 250 ? 5 : 0,
    }));
    for (let i = 0; i < customers.length; i += 500) {
      await prisma.customer.createMany({ data: customers.slice(i, i + 500) });
    }

    // Products: page 1 + last page reach product 2105.
    let r = await admin.get('/api/products?page=1&limit=48');
    assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 200));
    assert.equal(r.data.total, 2105);
    assert.equal(r.data.items.length, 48);
    assert.equal(r.data.hasMore, true);
    assert.equal(r.headers.get('x-total-count'), '2105');
    r = await admin.get(`/api/products?page=${r.data.totalPages}&limit=48`);
    assert.equal(r.data.hasMore, false);
    assert.ok(r.data.items.some((p) => p.name === 'Prod 2104'), 'last product reachable');
    // Server search finds the row past the old cap; token AND works.
    r = await admin.get('/api/products?q=Prod%202104&page=1&limit=48');
    assert.equal(r.data.total, 1);
    assert.equal(r.data.items[0].barcode, 'PG2104');
    // Category + in-stock filters are server-side with true totals.
    r = await admin.get('/api/products?category=OddCat&page=1&limit=5');
    assert.equal(r.data.total, 1052);
    assert.ok(r.data.items.every((p) => p.category === 'OddCat'));
    r = await admin.get('/api/products?inStock=1&page=1&limit=5');
    assert.equal(r.data.total, 2095);
    // Low-stock filters BEFORE paging: 115 low (105 at stock 1 + 10 at 0),
    // page 2 of 100 has the remaining 15.
    r = await admin.get('/api/products?lowStock=1&page=2&limit=100');
    assert.equal(r.data.total, 115);
    assert.equal(r.data.items.length, 15);
    // ids= preserves caller order (favorites/quick tabs).
    const some = await admin.get('/api/products?q=Prod%200010&page=1&limit=1');
    const other = await admin.get('/api/products?q=Prod%200020&page=1&limit=1');
    r = await admin.get(`/api/products?ids=${other.data.items[0].id},${some.data.items[0].id}&page=1&limit=48`);
    assert.deepEqual(r.data.items.map((p) => p.name), ['Prod 0020', 'Prod 0010']);
    // Categories endpoint sees the whole catalog.
    r = await admin.get('/api/products/categories');
    assert.deepEqual(r.data.categories, ['EvenCat', 'OddCat']);
    // Legacy array callers: same shape, but truncation is explicit.
    r = await admin.get('/api/products?limit=2000');
    assert.ok(Array.isArray(r.data));
    assert.equal(r.data.length, 2000);
    assert.equal(r.headers.get('x-total-count'), '2105');
    assert.equal(r.headers.get('x-truncated'), 'true');

    // Customers: 505 total, last reachable by page and by search.
    r = await admin.get('/api/customers?page=6&limit=100');
    assert.equal(r.data.total, 505);
    assert.equal(r.data.items.length, 5);
    assert.equal(r.data.hasMore, false);
    r = await admin.get('/api/customers?q=Cust%200504&page=1&limit=5');
    assert.equal(r.data.total, 1);
    r = await admin.get('/api/customers');
    assert.ok(Array.isArray(r.data));
    assert.equal(r.headers.get('x-truncated'), 'true');

    // Udharo: page sum (50 x Rs10) must NOT be the reported total.
    r = await admin.get('/api/customers/udharo?page=1&limit=50&sort=largest');
    assert.equal(r.data.total, 250);
    assert.equal(r.data.items.length, 50);
    assert.equal(r.data.hasMore, true);
    assert.equal(r.data.totalDue, 2500); // aggregate over all 250 debtors
    assert.equal(r.data.count, 250);
    r = await admin.get('/api/customers/udharo?q=Cust%200249&page=1&limit=50');
    assert.equal(r.data.total, 1);
    assert.equal(r.data.totalDue, 2500); // stat stays global under search
    assert.equal(r.data.filteredTotalDue, 10);
    // Legacy udharo shape still carries every debtor + aggregates.
    r = await admin.get('/api/customers/udharo');
    assert.equal(r.data.customers.length, 250);
    assert.equal(r.data.totalDue, 2500);
    assert.equal(r.headers.get('x-truncated'), 'false');

    // Dena baki: same contract, aggregate totals.
    r = await admin.get('/api/customers/dena-baki?page=1&limit=50');
    assert.equal(r.data.total, 255);
    assert.equal(r.data.items.length, 50);
    assert.equal(r.data.totalDenaBaki, 1275);
    assert.equal(r.data.count, 255);
    r = await admin.get('/api/customers/dena-baki?q=Cust%200504&page=1&limit=50');
    assert.equal(r.data.total, 1);
    assert.equal(r.data.totalDenaBaki, 1275);
  } finally {
    await prisma.$disconnect();
    srv.stop();
  }
});
