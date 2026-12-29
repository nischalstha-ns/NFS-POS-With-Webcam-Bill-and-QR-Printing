// Regression tests for cluster-A backend/security/DB audit fixes
// (AUDIT_REPORTS/40a-audit-backend-security-db.md).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, client, TEST_SETUP_TOKEN } = require('./helpers');
const Database = require('better-sqlite3');

let srv, admin;
const PW = 'password123';

before(async () => {
  srv = await startServer(0);
  admin = client(srv.base);
});
after(() => srv.stop());

test('register race: concurrent first-boot registers create exactly one admin', async () => {
  const statuses = await Promise.all(
    [1, 2, 3, 4, 5].map((i) =>
      fetch(srv.base + '/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'A' + i, email: `race${i}@x.com`, password: PW, setupToken: TEST_SETUP_TOKEN }),
      }).then((r) => r.status)
    )
  );
  assert.equal(statuses.filter((s) => s === 201).length, 1, `statuses: ${statuses}`);
  const db = new Database(srv.dbPath, { readonly: true });
  assert.equal(db.prepare('SELECT count(*) n FROM User').get().n, 1);
  db.close();
  // log in as the winner for the rest of the suite
  for (let i = 1; i <= 5; i++) {
    const r = await admin.post('/api/auth/login', { email: `race${i}@x.com`, password: PW });
    if (r.status === 200) break;
  }
  assert.equal((await admin.get('/api/auth/me')).data.role, 'admin');
});

test('settings create-once: second POST is 403 and one row exists', async () => {
  const first = await admin.post('/api/settings', { shopName: 'Probe', address1: 'Ktm' });
  assert.equal(first.status, 201);
  const second = await admin.post('/api/settings', { shopName: 'Other', address1: 'Ktm' });
  assert.equal(second.status, 403);
  const db = new Database(srv.dbPath, { readonly: true });
  assert.equal(db.prepare('SELECT count(*) n FROM ShopSettings').get().n, 1);
  db.close();
});

test('confirmPassword with non-string JSON is 401, not 500', async () => {
  await admin.post('/api/settings/unlock/lock'); // grace off: password is the only way in
  for (const bad of [{ x: 1 }, 12345, ['x'], true]) {
    const r = await admin.post('/api/auth/users', { name: 'Z', email: 'z@x.com', password: PW, confirmPassword: bad });
    assert.equal(r.status, 401, `confirmPassword=${JSON.stringify(bad)}`);
    assert.equal(r.data.code, 'SETTINGS_UNLOCK_REQUIRED'); // non-string = no password supplied
  }
});

test('api-key webhook secret is encrypted at rest, plaintext shown once', async () => {
  const made = await admin.post('/api/api-keys', {
    name: 'probe',
    scopes: ['products:read'],
    webhookUrl: 'https://example.com/hook',
    confirmPassword: PW,
  });
  assert.equal(made.status, 201);
  assert.ok(made.data.webhookSecret);
  const db = new Database(srv.dbPath, { readonly: true });
  const row = db.prepare('SELECT webhookSecret FROM ApiKey WHERE id = ?').get(made.data.id);
  db.close();
  assert.notEqual(row.webhookSecret, made.data.webhookSecret);
  assert.ok(row.webhookSecret.startsWith('v1.'), 'stored as secretBox blob');
  // list view never returns it
  const list = await admin.get('/api/api-keys');
  assert.ok(!JSON.stringify(list.data).includes(made.data.webhookSecret));
  assert.equal(list.data.find((k) => k.id === made.data.id).webhookSecretSet, true);
  // rotation returns a fresh plaintext once and stores it encrypted
  const rotated = await admin.put(`/api/api-keys/${made.data.id}`, { webhookUrl: 'https://example.com/hook2', confirmPassword: PW });
  assert.equal(rotated.status, 200);
  assert.ok(rotated.data.webhookSecret && rotated.data.webhookSecret !== made.data.webhookSecret);
  const db2 = new Database(srv.dbPath, { readonly: true });
  const row2 = db2.prepare('SELECT webhookSecret FROM ApiKey WHERE id = ?').get(made.data.id);
  db2.close();
  assert.notEqual(row2.webhookSecret, rotated.data.webhookSecret);
});

test('webhookSecretOf: encrypted round-trips, legacy plaintext passes through', () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-test-secret-test-secret';
  const { encrypt } = require('../src/lib/secretBox');
  const { webhookSecretOf } = require('../src/lib/webhooks');
  assert.equal(webhookSecretOf(encrypt('s3cret-value')), 's3cret-value');
  assert.equal(webhookSecretOf('a'.repeat(64)), 'a'.repeat(64)); // pre-encryption rows
  assert.equal(webhookSecretOf(null), null);
});

test('masters import: invalid gstRate rejected, existing data untouched', async () => {
  const imp = (csv) => {
    const f = new FormData();
    f.append('file', new Blob([csv], { type: 'text/csv' }), 'x.csv');
    return fetch(srv.base + '/api/masters/tax-codes/import?type=HSN', {
      method: 'POST',
      headers: { cookie: admin.cookie() },
      body: f,
    }).then(async (r) => ({ status: r.status, data: await r.json() }));
  };
  assert.equal((await imp('code,description,gstRate\n1111,Good,13\n')).status, 200);
  for (const bad of ['abc', '1e999', '-5']) {
    const r = await imp(`code,description,gstRate\n2222,Bad,${bad}\n`);
    assert.equal(r.status, 400, `gstRate=${bad}`);
  }
  const summary = await admin.get('/api/masters/summary');
  assert.equal(summary.data.hsn, 1);
  const found = await admin.get('/api/masters/tax-codes/search?q=1111&type=HSN');
  assert.equal(found.data[0].gstRate, 13);
});

test('oversize certificate upload is 413, not 500', async () => {
  const f = new FormData();
  f.append('file', new Blob([Buffer.alloc(300 * 1024)]), 'c.p12');
  f.append('confirmPassword', PW);
  f.append('password', 'x');
  const r = await fetch(srv.base + '/api/verifactu/certificate', {
    method: 'POST',
    headers: { cookie: admin.cookie() },
    body: f,
  });
  assert.equal(r.status, 413);
});

test('backup zip includes payment-qr and restore brings it back', () => {
  const ds = require('../src/desktop/datastore');
  const mig = path.join(__dirname, '..', 'prisma', 'migrations');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nfs-audit-backup-'));
  assert.equal(ds.prepare({ dataDir: dir, migrationsDir: mig }).ok, true);
  for (const d of ['signatures', 'product-images', 'payment-qr']) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, d, 'a'.repeat(32) + '.png'), 'x');
  }
  const dest = path.join(dir, 'backup.zip');
  assert.equal(ds.createBackup({ dataDir: dir, destFile: dest }).ok, true);
  const { unzipSync } = require('fflate');
  const entries = Object.keys(unzipSync(new Uint8Array(fs.readFileSync(dest))));
  assert.ok(entries.some((e) => e.startsWith('payment-qr/')), `entries: ${entries}`);
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'nfs-audit-restore-'));
  assert.equal(ds.importInto({ dataDir: dir2, source: dest, migrationsDir: mig }).ok, true);
  assert.ok(fs.existsSync(path.join(dir2, 'payment-qr', 'a'.repeat(32) + '.png')));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
});
