// Area 4: manager role (SEC-001), sensitive-action authorization (SEC-002),
// audit log (SEC-003), validation spot checks (SEC-004), extra reports
// (REPORT), offline status/backup/restore staging (OFFLINE), large cart
// (PERF). Real server + throwaway DB via helpers, like the other suites.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, client } = require('./helpers');

let srv;
let admin;
let manager;
let cashier;
let managerId;
const PW = 'correct-horse-battery';
const MPW = 'manager-pass-1';

test.before(async () => {
  srv = await startServer(4191);
  admin = client(srv.base);
  assert.equal((await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW })).status, 201);
  assert.equal((await admin.post('/api/auth/login', { email: 'o@example.com', password: PW })).status, 200);
  assert.equal((await admin.post('/api/settings', { shopName: 'Area4 Shop', address1: '1 Main St', gstEnabled: false })).status, 201);
});
test.after(() => srv?.stop());

test('SEC-001 manager: fixed permission matrix, not admin', async () => {
  const mk = await admin.post('/api/auth/users', {
    name: 'Mina Manager', email: 'm@example.com', password: MPW, role: 'manager',
    permissions: [], confirmPassword: PW, // ignored: matrix is fixed
  });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  managerId = mk.data.id;
  assert.deepEqual([...mk.data.permissions].sort(),
    ['customers', 'discount', 'inventory', 'orders', 'purchasing', 'reports', 'returns']);

  manager = client(srv.base);
  assert.equal((await manager.post('/api/auth/login', { email: 'm@example.com', password: MPW })).status, 200);
  // Granular rights all pass:
  assert.equal((await manager.get('/api/reports/overview')).status, 200);
  const prod = await manager.post('/api/products', { barcode: 'A4-1', name: 'Area4 Widget', purchasePrice: 100, sellingPrice: 200, taxRate: 0, stock: 50, category: 'Widgets' });
  assert.equal(prod.status, 201, JSON.stringify(prod.data));
  // Admin-only powers do not:
  assert.equal((await manager.get('/api/auth/users')).status, 403);
  assert.equal((await manager.put('/api/settings', { shopName: 'Hacked', confirmPassword: MPW })).status, 403);
  assert.equal((await manager.get('/api/audit')).status, 403);
  assert.equal((await manager.post('/api/offline/backup', { confirmPassword: MPW })).status, 403);
});

test('SEC-001 demoting a manager resets to cashier defaults', async () => {
  const demote = await admin.put(`/api/auth/users/${managerId}`, { role: 'cashier', confirmPassword: PW });
  assert.equal(demote.status, 200, JSON.stringify(demote.data));
  assert.deepEqual([...demote.data.permissions].sort(), ['customers', 'discount', 'orders', 'returns']);
  const promote = await admin.put(`/api/auth/users/${managerId}`, { role: 'manager', confirmPassword: PW });
  assert.equal(promote.status, 200);
  assert.equal(promote.data.permissions.length, 7);
});

test('SEC-002 refunds need returns right + password; cancel stays admin+password', async () => {
  const prod = (await admin.get('/api/products')).data.find((p) => p.barcode === 'A4-1');
  const sale = await manager.post('/api/invoices', { items: [{ productId: prod.id, quantity: 2 }], paymentMethod: 'CASH', amountPaid: 400 });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  const lineId = (await admin.get(`/api/invoices/${sale.data.id}`)).data.items[0].id;

  // Manager without password confirm: blocked.
  const noPw = await manager.post('/api/returns', { invoiceId: sale.data.id, items: [{ invoiceItemId: lineId, quantity: 1 }], refundMethod: 'CASH' });
  assert.equal(noPw.status, 401);
  assert.equal(noPw.data.code, 'PASSWORD_CONFIRM_REQUIRED');
  // Manager with own password: allowed (returns is in the matrix).
  const ok = await manager.post('/api/returns', { invoiceId: sale.data.id, items: [{ invoiceItemId: lineId, quantity: 1 }], refundMethod: 'CASH', confirmPassword: MPW });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.totalRefund, 200);

  // Cashier without returns right: blocked even with password.
  const mk = await admin.post('/api/auth/users', { name: 'Cal Cashier', email: 'cal@example.com', password: 'cashier-pass-1', role: 'cashier', permissions: [], confirmPassword: PW });
  assert.equal(mk.status, 201);
  cashier = client(srv.base);
  assert.equal((await cashier.post('/api/auth/login', { email: 'cal@example.com', password: 'cashier-pass-1' })).status, 200);
  assert.equal((await cashier.post('/api/returns', { invoiceId: sale.data.id, items: [{ invoiceItemId: lineId, quantity: 1 }], confirmPassword: 'cashier-pass-1' })).status, 403);
  // Cashier cannot change prices/stock (no inventory right).
  assert.equal((await cashier.put(`/api/products/${prod.id}`, { sellingPrice: 1 })).status, 403);

  // Cancel: manager cannot, admin needs password + reason.
  const sale2 = await manager.post('/api/invoices', { items: [{ productId: prod.id, quantity: 1 }], paymentMethod: 'CARD' });
  assert.equal(sale2.status, 201, JSON.stringify(sale2.data));
  assert.equal((await manager.post(`/api/invoices/${sale2.data.id}/cancel`, { reason: 'mistake', confirmPassword: MPW })).status, 403);
  assert.equal((await admin.post(`/api/invoices/${sale2.data.id}/cancel`, { reason: 'mistake' })).status, 401);
  assert.equal((await admin.post(`/api/invoices/${sale2.data.id}/cancel`, { reason: 'mistake', confirmPassword: PW })).status, 200);
});

test('SEC-003 audit log records sensitive actions, admin-only', async () => {
  // Audit writes are fire-and-forget; give them a beat.
  await new Promise((r) => setTimeout(r, 300));
  const res = await admin.get('/api/audit?limit=100');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const actions = res.data.entries.map((e) => e.action);
  for (const expected of ['user.create', 'user.update', 'return.create', 'invoice.cancel', 'auth.login', 'product.create']) {
    assert.ok(actions.includes(expected), `missing audit action ${expected}: ${actions.join(',')}`);
  }
  const ret = res.data.entries.find((e) => e.action === 'return.create');
  assert.equal(ret.userName, 'Mina Manager');
  assert.equal(ret.userRole, 'manager');
  assert.equal(ret.detail.totalRefund, 200);
  // No secret material in the trail.
  assert.ok(!JSON.stringify(res.data).includes(MPW));
  // Filter works.
  const filtered = await admin.get('/api/audit?action=return');
  assert.ok(filtered.data.entries.every((e) => e.action.startsWith('return')));
});

test('REPORT by-cashier / payment reconciliation / valuation / export', async () => {
  const byCashier = await admin.get('/api/reports/by-cashier');
  assert.equal(byCashier.status, 200, JSON.stringify(byCashier.data));
  const mina = byCashier.data.cashiers.find((c) => c.cashier === 'Mina Manager');
  assert.ok(mina, JSON.stringify(byCashier.data));
  assert.equal(mina.bills, 1); // second bill was cancelled
  assert.equal(mina.revenue, 400);

  const recon = await admin.get('/api/reports/payment-reconciliation');
  assert.equal(recon.status, 200, JSON.stringify(recon.data));
  const cash = recon.data.byMethod.find((m) => m.method === 'CASH');
  assert.equal(cash.collected, 400);
  assert.equal(cash.refunds, 200);
  assert.equal(cash.net, 200);
  assert.equal(recon.data.billed, 400);

  const valuation = await admin.get('/api/reports/inventory-valuation');
  assert.equal(valuation.status, 200, JSON.stringify(valuation.data));
  // 50 stocked - 2 sold + 1 returned = 49 units at cost 100 / retail 200.
  assert.equal(valuation.data.costValue, 4900);
  assert.equal(valuation.data.retailValue, 9800);
  assert.equal(valuation.data.byCategory[0].category, 'Widgets');

  const byProduct = await admin.get('/api/reports/by-product');
  assert.equal(byProduct.data.products[0].name, 'Area4 Widget');
  assert.equal(byProduct.data.products[0].marginPct, 50);

  const csv = await admin.get('/api/reports/inventory-export.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.data.toString(), /barcode,sku,name,category,purchasePrice,sellingPrice/);
  assert.match(csv.data.toString(), /Area4 Widget/);

  // Manager may read reports; cashier without the right may not.
  assert.equal((await manager.get('/api/reports/payment-reconciliation')).status, 200);
  assert.equal((await cashier.get('/api/reports/overview')).status, 403);
});

test('SEC-004 invalid report dates are rejected, not rolled over', async () => {
  assert.equal((await admin.get('/api/reports/overview?from=2026-02-30&to=2026-03-01')).status, 400);
  assert.equal((await admin.get('/api/reports/by-cashier?from=not-a-date')).status, 400);
});

test('OFFLINE status is honest: local mode, no queue, last backup tracked', async () => {
  const before = await admin.get('/api/offline/status');
  assert.equal(before.status, 200, JSON.stringify(before.data));
  assert.equal(before.data.mode, 'local');
  assert.equal(before.data.syncQueue, 'none');
  assert.equal(before.data.pendingSync, 0);
  assert.equal(before.data.database.integrity, 'ok');
  assert.equal(before.data.lastBackup, null);
  // Any signed-in staff may read status.
  assert.equal((await cashier.get('/api/offline/status')).status, 200);
});

test('OFFLINE backup download, validate, stage + cancel restore', async () => {
  assert.equal((await admin.post('/api/offline/backup', {})).status, 401);
  const backup = await admin.post('/api/offline/backup', { confirmPassword: PW });
  assert.equal(backup.status, 200);
  assert.ok(Buffer.isBuffer(backup.data) && backup.data.length > 1000, 'zip bytes');
  assert.equal(backup.data[0], 0x50); // 'P' of PK zip header

  const status = await admin.get('/api/offline/status');
  assert.ok(status.data.lastBackup?.name.endsWith('.zip'));

  // Validate inflates the archive: admin + password header required.
  assert.equal((await admin.raw('/api/offline/restore/validate', backup.data, 'application/zip')).status, 401);
  const valid = await admin.raw('/api/offline/restore/validate', backup.data, 'application/zip', { 'x-confirm-password': PW });
  assert.equal(valid.status, 200, JSON.stringify(valid.data));
  assert.equal(valid.data.summary.shopName, 'Area4 Shop');
  assert.ok(valid.data.summary.products >= 1);

  const garbage = await admin.raw('/api/offline/restore/validate', Buffer.from('not a backup'), 'application/zip', { 'x-confirm-password': PW });
  assert.equal(garbage.status, 400);

  // Stage requires the password header.
  const noPw = await fetch(`${srv.base}/api/offline/restore`, {
    method: 'POST', headers: { cookie: admin.cookie(), 'content-type': 'application/octet-stream' }, body: backup.data,
  });
  assert.equal(noPw.status, 401);
  const staged = await fetch(`${srv.base}/api/offline/restore`, {
    method: 'POST',
    headers: { cookie: admin.cookie(), 'content-type': 'application/octet-stream', 'x-confirm-password': PW },
    body: backup.data,
  });
  assert.equal(staged.status, 200, await staged.clone().text().catch(() => ''));
  assert.equal((await admin.get('/api/offline/status')).data.restoreStaged, true);

  // Cancel it so the throwaway server never applies it.
  assert.equal((await admin.del('/api/offline/restore/staged', { confirmPassword: PW })).status, 200);
  assert.equal((await admin.get('/api/offline/status')).data.restoreStaged, false);
});

test('OFFLINE staged restore applies on boot and preserves current data', async () => {
  // Unit-level: applyStagedRestore against a scratch data dir, using the
  // same env contract the server boot uses.
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nfs-pos-restore-'));
  const prevDb = process.env.DATABASE_URL;
  const prevData = process.env.NODEDR_DATA_DIR;
  try {
    // Build a "current" DB and a backup of it via the running server files:
    // simpler — copy the test server DB as both current and staged source,
    // then change a marker row in current and prove boot-apply reverts it.
    const Database = require('better-sqlite3');
    // Consistent copies (the live DB is WAL; a plain file copy can miss rows).
    const src = new Database(srv.dbPath, { readonly: true });
    await src.backup(path.join(dir, 'pos.db'));
    await src.backup(path.join(dir, '.restore-staged'));
    src.close();
    const db = new Database(path.join(dir, 'pos.db'));
    db.prepare("UPDATE ShopSettings SET shopName='Before Restore'").run();
    db.close();
    fs.writeFileSync(path.join(dir, '.restore-staged.json'), JSON.stringify({ stagedAt: new Date().toISOString() }));
    process.env.DATABASE_URL = `file:${path.join(dir, 'pos.db')}`;
    process.env.NODEDR_DATA_DIR = dir;
    delete require.cache[require.resolve('../src/lib/offline')];
    delete require.cache[require.resolve('../src/lib/dataDir')];
    const offline = require('../src/lib/offline');
    const result = offline.applyStagedRestore();
    assert.equal(result.applied, true, JSON.stringify(result));
    const after = new Database(path.join(dir, 'pos.db'), { readonly: true });
    assert.equal(after.prepare('SELECT shopName FROM ShopSettings LIMIT 1').get().shopName, 'Area4 Shop');
    after.close();
    assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('pre-import-')), 'pre-restore data preserved');
    assert.equal(fs.existsSync(path.join(dir, '.restore-staged.json')), false);
  } finally {
    if (prevDb === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prevDb;
    if (prevData === undefined) delete process.env.NODEDR_DATA_DIR; else process.env.NODEDR_DATA_DIR = prevData;
    delete require.cache[require.resolve('../src/lib/offline')];
    delete require.cache[require.resolve('../src/lib/dataDir')];
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PERF large cart: 200-line checkout stays correct and fast', async () => {
  const Database = require('better-sqlite3');
  const db = new Database(srv.dbPath);
  const insert = db.prepare(
    `INSERT INTO "Product" (barcode, name, category, purchasePrice, sellingPrice, taxRate, discountValue, stock, trackSerial, warrantyMonths, reorderPoint, damagedStock, createdAt, updatedAt)
     VALUES (?, ?, 'Bulk', 10, 25, 0, 0, 100, 0, 0, 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
  );
  const ids = [];
  db.transaction(() => {
    for (let i = 0; i < 200; i++) ids.push(insert.run(`A4-BULK-${i}`, `Bulk Item ${i}`).lastInsertRowid);
  })();
  db.close();
  const t0 = performance.now();
  const sale = await admin.post('/api/invoices', {
    items: ids.map((id) => ({ productId: Number(id), quantity: 2 })),
    paymentMethod: 'CASH', amountPaid: 10000,
  });
  const ms = performance.now() - t0;
  assert.equal(sale.status, 201, JSON.stringify(sale.data).slice(0, 300));
  assert.equal(sale.data.totalAmount, 200 * 2 * 25);
  assert.ok(ms < 5000, `200-line checkout took ${Math.round(ms)}ms`);
  console.log(`large-cart 200 lines: ${Math.round(ms)}ms`);
});
