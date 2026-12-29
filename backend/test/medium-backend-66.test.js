// Audit 66 medium backend fixes: unshifted drawer cash in day-end
// reconciliation, audit gaps, plain-HTTP session lifetime, streamed
// invoice export, bounded dashboard aggregates, dena cap message and
// supplier cash drawer movement. One shop, sequential story with exact
// drawer arithmetic (no double-counting).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');

const PW = 'correct-horse-battery';
const CASHIER_PW = 'cashier-pass-1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Raw login with a chosen Host header (fetch will not let us set Host), to
// simulate a plain-HTTP LAN address vs localhost vs forwarded HTTPS.
function rawLogin(base, headers) {
  const url = new URL(base);
  const body = JSON.stringify({ email: 'o@example.com', password: PW });
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: url.hostname, port: url.port, path: '/api/auth/login', method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, setCookie: (res.headers['set-cookie'] || []).join('; ') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
const jwtTtlSeconds = (setCookie) => {
  const token = /nodedr_session=([^;]+)/.exec(setCookie)[1];
  const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  return payload.exp - payload.iat;
};

test('audit 66 medium: unshifted cash, audit gaps, session, export, dashboard, lows', async () => {
  const srv = await startServer(4391);
  const Database = require('better-sqlite3');
  const sql = (stmt, ...args) => {
    const db = new Database(srv.dbPath);
    try { return db.prepare(stmt).run(...args); } finally { db.close(); }
  };
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    assert.equal((await admin.post('/api/settings', { shopName: 'NFS Test Shop', address1: 'Tokha' })).status, 201);
    const mkCashier = await admin.post('/api/auth/users', {
      name: 'Cash', email: 'c@example.com', password: CASHIER_PW, role: 'cashier',
      permissions: ['customers', 'returns'], confirmPassword: PW,
    });
    assert.equal(mkCashier.status, 201, JSON.stringify(mkCashier.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: CASHIER_PW });

    const mk = async (barcode, name, price) => {
      const r = await admin.post('/api/products', { barcode, name, purchasePrice: price / 2, sellingPrice: price, stock: 50 });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const shirt = await mk('3000000000001', 'Shirt', 900);
    const cap = await mk('3000000000002', 'Cap', 200);
    const sell = async (who, product, amountPaid) => {
      const r = await who.post('/api/invoices', { items: [{ productId: product.id, quantity: 1 }], amountPaid });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data;
    };
    const day = async () => {
      const r = await admin.get('/api/shifts/day-summary');
      assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
      return r.data;
    };

    // ---- 1. Cash with no open shift is expected in the drawer ----
    const sale1 = await sell(cashier, shirt, 900); // cashier, no shift
    let summary = await day();
    assert.equal(summary.cashSales, 900);
    assert.equal(summary.expectedCash, 900, 'unshifted cash sale in expected cash');
    assert.equal(summary.unshiftedIncluded, true);
    assert.equal(summary.unshiftedCashNet, 900);
    assert.equal(summary.openingCash, 0);

    // Unshifted cash out: drawer expense, supplier cash, dena payout.
    const exp = await cashier.post('/api/expenses', { category: 'tea', amount: 100, paidFromDrawer: true });
    assert.equal(exp.status, 201, JSON.stringify(exp.data));
    assert.equal(exp.data.paidFromDrawer, true, 'drawer intent kept without a shift');
    assert.equal(exp.data.shiftId, null);
    const supplier = (await admin.post('/api/purchasing/suppliers', { name: 'Himal Traders' })).data;
    const supPay = await admin.post(`/api/purchasing/suppliers/${supplier.id}/payments`, { amount: 300, method: 'CASH' });
    assert.equal(supPay.status, 201, JSON.stringify(supPay.data));
    assert.equal(supPay.data.drawerMovement, false, 'no shift -> no movement, counted as unshifted');
    const customer = (await admin.post('/api/customers', { name: 'Sita', phone: '9800000010' })).data;
    sql('UPDATE Customer SET creditBalance = 500 WHERE id = ?', customer.id);
    // Low: dena payout over cap says plainly what was actually paid.
    const dena = await admin.post(`/api/customers/${customer.id}/dena-baki-pay`, { amount: 999, method: 'CASH' });
    assert.equal(dena.status, 200, JSON.stringify(dena.data));
    assert.equal(dena.data.paidAmount, 500);
    assert.equal(dena.data.requestedAmount, 999);
    assert.equal(dena.data.capped, true);
    assert.match(dena.data.message, /Only Rs\. 500 dena baki was there, so Rs\. 500 was paid/);
    summary = await day();
    assert.equal(summary.expectedCash, 0, '900 - 100 expense - 300 supplier - 500 dena');
    assert.equal(summary.expectedCashBreakdown.supplierCash, 300);
    assert.equal(summary.expectedCashBreakdown.denaCash, 500);
    assert.equal(summary.expectedCashBreakdown.drawerExpenses, 100);

    // Unshifted cash in: udharo collected. Then an unshifted sale + return.
    sql('UPDATE Customer SET totalDue = 400 WHERE id = ?', customer.id);
    const duePay = await admin.post(`/api/customers/${customer.id}/udharo-payment`, { amount: 400, method: 'CASH' });
    assert.equal(duePay.status, 200, JSON.stringify(duePay.data));
    const capSale = await sell(cashier, cap, 200);
    summary = await day();
    assert.equal(summary.expectedCash, 600, '400 due collected + 200 sale');
    const ret = await cashier.post('/api/returns', {
      invoiceId: capSale.id,
      items: [{ invoiceItemId: capSale.items[0].id, quantity: 1 }],
      refundMethod: 'CASH', confirmPassword: CASHIER_PW,
    });
    assert.equal(ret.status, 201, JSON.stringify(ret.data));
    assert.equal(ret.data.shiftId, null);
    summary = await day();
    assert.equal(summary.expectedCash, 400, 'standalone unshifted cash return out');
    assert.equal(summary.cashRefunds, 200);

    // Open a shift with the counted drawer (400 already includes all the
    // unshifted net above): pre-opening cash must NOT count again.
    const opened = await admin.post('/api/shifts/open', { openingCash: 400 });
    assert.equal(opened.status, 201, JSON.stringify(opened.data));
    await sell(admin, shirt, 900); // shifted
    await sell(cashier, cap, 200); // unshifted, during admin's shift
    let current = await admin.get('/api/shifts/current');
    assert.equal(current.data.expectedCash, 1500, '400 float + 900 shifted + 200 unshifted');
    assert.equal(current.data.unshiftedCashNet, 200);
    assert.equal(current.data.unshiftedIncluded, true);
    summary = await day();
    assert.equal(summary.expectedCash, 1500, 'day-end agrees, no double count');
    assert.equal(summary.unshiftedCashNet, 200, 'only unshifted after the baseline opening');
    assert.equal(summary.openingCash, 400);

    // Low: supplier cash with an open shift creates a drawer movement.
    const supPay2 = await admin.post(`/api/purchasing/suppliers/${supplier.id}/payments`, { amount: 100, method: 'CASH' });
    assert.equal(supPay2.data.drawerMovement, true);
    current = await admin.get('/api/shifts/current');
    assert.equal(current.data.expectedCash, 1400);
    assert.ok(current.data.movements.some((m) => m.type === 'OUT' && m.amount === 100 && /Supplier payment/.test(m.note)));
    summary = await day();
    assert.equal(summary.expectedCash, 1400, 'supplier cash counted once (source row, not movement too)');

    // Shifted dena out + shifted udharo cash in, via movements, once each.
    sql('UPDATE Customer SET creditBalance = 50, totalDue = 60 WHERE id = ?', customer.id);
    assert.equal((await admin.post(`/api/customers/${customer.id}/dena-baki-pay`, { amount: 50, method: 'CASH' })).data.capped, false);
    assert.equal((await admin.post(`/api/customers/${customer.id}/udharo-payment`, { amount: 60, method: 'CASH' })).status, 200);
    current = await admin.get('/api/shifts/current');
    assert.equal(current.data.expectedCash, 1410, '1400 - 50 dena + 60 due');
    summary = await day();
    assert.equal(summary.expectedCash, 1410);
    const closed = await admin.post('/api/shifts/close', { countedCash: 1410 });
    assert.equal(closed.status, 200, JSON.stringify(closed.data));
    assert.equal(closed.data.expectedCash, 1410);
    assert.equal(closed.data.variance, 0);
    summary = await day();
    assert.equal(summary.expectedCash, 1410);
    assert.equal(summary.countedCash, 1410);
    assert.equal(summary.difference, 0);

    // ---- 2. Audit gaps ----
    assert.equal((await admin.put(`/api/customers/${customer.id}/card`, { cardUid: '04:A3:B2:C1' })).status, 200);
    assert.equal((await admin.put(`/api/customers/${customer.id}/card`, { cardUid: null })).status, 200);
    assert.equal((await admin.get(`/api/payments/share/${sale1.id}`)).status, 200);
    assert.equal((await admin.post('/api/payments/terminal/charge', { amount: 100 })).status, 409, 'no terminal configured');
    assert.notEqual((await admin.post('/api/payments/terminal/cancel/pi_test_1', {})).status, 200);
    assert.equal((await admin.post('/api/update/apply', { confirmPassword: PW })).status, 501, 'no updater in test');
    // Failed step-up: wrong password audited, missing password is just the prompt.
    const auditCount = async (action) => (await admin.get(`/api/audit?action=${action}&limit=500`)).data.total;
    await sleep(150);
    await admin.post('/api/settings/unlock/lock'); // end 1-hour grace for the step-up checks below
    const beforeFails = await auditCount('auth.password-confirm-failed');
    assert.equal((await admin.put('/api/settings', { shopName: 'X' })).status, 401);
    await sleep(150);
    assert.equal(await auditCount('auth.password-confirm-failed'), beforeFails, 'missing password not a failed attempt');
    assert.equal((await admin.put('/api/settings', { shopName: 'X', confirmPassword: 'wrong-password' })).status, 401);
    await sleep(250);
    for (const action of [
      'customer.card-link', 'customer.card-unlink', 'invoice.share-link-mint',
      'payments.terminal-charge', 'payments.terminal-cancel', 'update.apply',
      'auth.password-confirm-failed',
    ]) {
      assert.ok((await auditCount(action)) >= 1, `audit has ${action}`);
    }
    const cardAudit = await admin.get('/api/audit?action=customer.card-link');
    assert.ok(!JSON.stringify(cardAudit.data).includes('04A3B2C1'), 'card UID never in audit detail');

    // ---- 3. Session lifetime by transport ----
    const lan = await rawLogin(srv.base, { host: '192.168.1.50:1994' });
    assert.equal(lan.status, 200);
    assert.match(lan.setCookie, /Max-Age=43200/i, 'plain-HTTP LAN session is 12h');
    assert.equal(jwtTtlSeconds(lan.setCookie), 43200);
    assert.doesNotMatch(lan.setCookie, /;\s*Secure/i);
    const local = await rawLogin(srv.base, { host: 'localhost:1994' });
    assert.match(local.setCookie, /Max-Age=2592000/i, 'localhost shop till keeps 30d');
    assert.equal(jwtTtlSeconds(local.setCookie), 2592000);
    const https = await rawLogin(srv.base, { host: '192.168.1.50:1994', 'x-forwarded-proto': 'https' });
    assert.match(https.setCookie, /Max-Age=2592000/i, 'HTTPS keeps 30d');
    assert.match(https.setCookie, /;\s*Secure/i);

    // ---- 5. Dashboard aggregates (bounded) ----
    const dashSummary = await admin.get('/api/invoices/summary');
    assert.equal(dashSummary.status, 200);
    assert.equal(dashSummary.data.todaysCount, 4, 'shirt, cap, shirt, cap');
    assert.equal(dashSummary.data.todaysRevenue, 2200);
    // An ancient bulk sale must not dominate top items / payment mix.
    sql(`INSERT INTO Invoice (invoiceNumber, subtotal, totalAmount, paymentMethod, amountPaid, createdAt)
         VALUES ('OLD-1', 99900, 99900, 'CARD', 99900, datetime('now', '-100 days'))`);
    const db = new Database(srv.dbPath);
    const oldId = db.prepare("SELECT id FROM Invoice WHERE invoiceNumber = 'OLD-1'").get().id;
    db.prepare(`INSERT INTO InvoiceItem (invoiceId, productId, name, quantity, price, total)
                VALUES (?, ?, 'Ancient Widget', 999, 100, 99900)`).run(oldId, shirt.id);
    db.close();
    const analytics = await admin.get('/api/invoices/analytics');
    assert.equal(analytics.status, 200, JSON.stringify(analytics.data).slice(0, 200));
    assert.equal(analytics.data.trend.length, 14);
    assert.equal(analytics.data.trend[13].revenue, 2200);
    assert.equal(analytics.data.trend[13].count, 4);
    assert.equal(analytics.data.rangeDays, 90);
    assert.ok(!analytics.data.topProducts.some((t) => t.name === 'Ancient Widget'), 'top items bounded to 90 days');
    assert.ok(!analytics.data.paymentMethods.some((m) => m.method === 'CARD'), 'payment mix bounded to 90 days');

    // ---- 4. Streamed export over multiple batches ----
    const db2 = new Database(srv.dbPath);
    const insert = db2.prepare(`INSERT INTO Invoice (invoiceNumber, customerName, subtotal, totalAmount, paymentMethod, amountPaid)
                                VALUES (?, 'Bulk Buyer', 10, 10, 'CASH', 10)`);
    db2.transaction(() => { for (let i = 0; i < 600; i++) insert.run(`BULK-${i}`); })();
    db2.close();
    const exported = await admin.get('/api/invoices/export.csv');
    assert.equal(exported.status, 200);
    const csv = exported.data.toString();
    const lines = csv.trim().split('\r\n');
    assert.match(lines[0], /^Invoice Number,Date,Customer/);
    assert.equal(lines.length, 1 + 4 + 1 + 600, 'header + every invoice across batches');
    assert.ok(lines[1].startsWith('BULK-599,'), 'newest first');
    assert.ok(csv.includes('Bulk Buyer'));
    assert.equal((await admin.get('/api/invoices/export.csv?from=not-a-date')).status, 400);
  } finally {
    srv.stop();
  }
});
