// Perf check (not a test): GET /products/pos-search latency at catalog
// sizes 100 / 1,000 / 10,000. Seeds a throwaway DB via better-sqlite3
// against the test server's DB file, then times real HTTP requests.
// Run: node test/pos-search-perf.js
const Database = require('better-sqlite3');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';
const CATEGORIES = ['Footwear', 'Apparel', 'Tools', 'Grocery', 'Electronics'];
const WORDS = ['Shirt', 'Cap', 'Jacket', 'Watch', 'Bag', 'Bottle', 'Chair', 'Lamp', 'Phone', 'Book'];

function seed(db, from, to) {
  const insert = db.prepare(
    `INSERT INTO "Product" (barcode, sku, nfsCode, name, category, purchasePrice, sellingPrice, taxRate, discountValue, stock, trackSerial, warrantyMonths, reorderPoint, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, 100, 200, 0, 0, 50, 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
  );
  const tx = db.transaction(() => {
    for (let i = from; i < to; i++) {
      const name = i % 10 === 0 ? `Running Shoes Model ${i}` : `${WORDS[i % WORDS.length]} Item ${i}`;
      insert.run(
        `89${String(i).padStart(11, '0')}`,
        `SKU-${i}`,
        `NFS-${String(i + 1).padStart(3, '0')}`,
        name,
        CATEGORIES[i % CATEGORIES.length]
      );
    }
  });
  tx();
}

function seedSales(db) {
  // One invoice with lines so empty-q frequent/recent suggestions do real work.
  const inv = db
    .prepare(`INSERT INTO "Invoice" (invoiceNumber, subtotal, totalAmount, createdAt) VALUES ('INV-PERF-1', 2000, 2000, CURRENT_TIMESTAMP)`)
    .run();
  const item = db.prepare(
    `INSERT INTO "InvoiceItem" (invoiceId, productId, name, quantity, price, total) VALUES (?, ?, ?, ?, 200, 200)`
  );
  const ids = db.prepare(`SELECT id, name FROM "Product" ORDER BY id LIMIT 20`).all();
  const tx = db.transaction(() => ids.forEach((p, i) => item.run(inv.lastInsertRowid, p.id, p.name, 20 - i)));
  tx();
}

async function timeQuery(admin, q, runs = 20) {
  const url = `/api/products/pos-search?q=${encodeURIComponent(q)}&limit=10`;
  for (let i = 0; i < 3; i++) await admin.get(url); // warmup
  const times = [];
  let count = 0;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const r = await admin.get(url);
    times.push(performance.now() - t0);
    if (r.status !== 200) throw new Error(`pos-search ${q} -> ${r.status} ${JSON.stringify(r.data)}`);
    count = r.data.results.length;
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
  return { median, avg, p95, count };
}

async function main() {
  const srv = await startServer(4199);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'Perf Shop', address1: 'Tokha' });

    const db = new Database(srv.dbPath);
    db.pragma('journal_mode = WAL');
    const sizes = [100, 1000, 10000];
    let seeded = 0;
    console.log('| products | query | results | median ms | avg ms | p95 ms |');
    console.log('|---:|---|---:|---:|---:|---:|');
    for (const size of sizes) {
      seed(db, seeded, size);
      if (seeded === 0) seedSales(db);
      seeded = size;
      const lastBarcode = `89${String(size - 1).padStart(11, '0')}`;
      const queries = [
        ['exact barcode', lastBarcode],
        ['partial name', 'running shoes'],
        ['typo', 'shose'],
        ['empty suggestions', ''],
      ];
      for (const [label, q] of queries) {
        const r = await timeQuery(admin, q);
        console.log(
          `| ${size} | ${label} | ${r.count} | ${r.median.toFixed(1)} | ${r.avg.toFixed(1)} | ${r.p95.toFixed(1)} |`
        );
      }
    }
    db.close();
  } finally {
    await srv.stop();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
