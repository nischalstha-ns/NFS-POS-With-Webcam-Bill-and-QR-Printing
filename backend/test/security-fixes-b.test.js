// Security fixes part B (AUDIT_REPORTS/60 High 2-5):
//  (3) stored secret never sent to a changed destination without
//      password confirm / re-entry (backend-connection test, Codes bridge)
//  (4) backup-restore zip bomb caps + validate requires admin+password
//  (5) audit: drawer open, dena-baki payout, credit adjustment, scanner
//      pairing/revoke, exports, portal-link mint
//  (6) mobile scanner: pairing/revoke manager+admin, single-use default
//      (multi-use = admin setting), phone lookup hides nfsCode/purchasePrice
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { zipSync } = require('fflate');
const { startServer, client } = require('./helpers');
const { storedSecretToNewDestination } = require('../src/lib/backendConnection');
const { assertSafeBackupZip } = require('../src/lib/zipGuard');
const { minimalProduct } = require('../src/lib/scanLookup');
const datastore = require('../src/desktop/datastore');

const PW = 'correct-horse-battery';

test('storedSecretToNewDestination: only blank-key reuse at a changed origin', () => {
  const stored = { supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'stored-key' };
  assert.equal(storedSecretToNewDestination('supabase', { supabaseUrl: 'https://evil.example.com', supabaseAnonKey: '' }, stored), true);
  assert.equal(storedSecretToNewDestination('supabase', { supabaseUrl: 'https://abc.supabase.co/rest', supabaseAnonKey: '' }, stored), false, 'same origin');
  assert.equal(storedSecretToNewDestination('supabase', { supabaseUrl: 'https://evil.example.com', supabaseAnonKey: 'fresh-key' }, stored), false, 're-entered key');
  assert.equal(storedSecretToNewDestination('supabase', { supabaseUrl: 'https://evil.example.com' }, {}), false, 'nothing stored');

  const fb = { firebaseProjectId: 'shop-1', firebaseApiKey: 'stored' };
  assert.equal(storedSecretToNewDestination('firebase', { firebaseProjectId: 'other-2', firebaseApiKey: '' }, fb), true);
  assert.equal(storedSecretToNewDestination('firebase', { firebaseProjectId: 'shop-1', firebaseApiKey: '' }, fb), false);
  assert.equal(storedSecretToNewDestination('custom', { customUrl: 'https://evil.example.com' }, stored), false);
  assert.equal(storedSecretToNewDestination('local', {}, stored), false);
});

test('zipGuard backup limits: ratio bomb, entry flood refused; normal backup passes', () => {
  const bomb = Buffer.from(zipSync({ 'pos.db': new Uint8Array(60 * 1024 * 1024) })); // zeros: ~60 KB archive
  assert.ok(bomb.length < 1024 * 1024);
  assert.throws(() => assertSafeBackupZip(bomb), (e) => e.status === 400 && /too large/.test(e.message));

  const many = Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [`product-images/${i}.jpg`, new Uint8Array(4)]));
  assert.throws(() => assertSafeBackupZip(Buffer.from(zipSync(many))), /too many parts/);

  // Incompressible-ish payload under every cap passes (random bytes).
  const crypto = require('crypto');
  const ok = Buffer.from(zipSync({
    'manifest.json': new TextEncoder().encode('{"format":1}'),
    'pos.db': new Uint8Array(crypto.randomBytes(2 * 1024 * 1024)),
  }));
  const info = assertSafeBackupZip(ok);
  assert.equal(info.entries, 2);
});

test('datastore inspectSource refuses a bomb and never writes traversal entries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nfs-bomb-'));
  try {
    const bombPath = path.join(dir, 'bomb.zip');
    fs.writeFileSync(bombPath, Buffer.from(zipSync({
      'pos.db': new Uint8Array(60 * 1024 * 1024),
      'signatures/../../evil.txt': new TextEncoder().encode('pwned'),
    })));
    const res = datastore.inspectSource({ source: bombPath, migrationsDir: path.join(__dirname, '..', 'prisma', 'migrations'), scratchDir: dir });
    assert.equal(res.ok, false);
    assert.match(res.message, /too large/);
    assert.equal(fs.existsSync(path.join(dir, 'evil.txt')), false);
    assert.equal(fs.existsSync(path.join(path.dirname(dir), 'evil.txt')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('minimalProduct hides admin-only fields from phones', () => {
  const p = minimalProduct(
    { id: 1, name: 'Shirt', sku: 'S1', barcode: '123', nfsCode: 'NFS-007', purchasePrice: 500, sellingPrice: 1000, stock: 3 },
    null,
  );
  assert.equal('nfsCode' in p, false);
  assert.equal('purchasePrice' in p, false);
  assert.equal(p.price, 1000);
});

test('API: secret-destination gates, scanner roles, validate password, audit trail', async () => {
  const srv = await startServer(4391);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    await admin.post('/api/settings', { shopName: 'SecB Shop', address1: 'Tokha', currencyCode: 'NPR' });

    // (3a) Backend-connection test: stored key + changed origin needs confirm.
    const saved = await admin.put('/api/settings/backend-connection', {
      provider: 'supabase',
      config: { supabaseUrl: 'https://localhost:9', supabaseAnonKey: 'stored-anon-key-1234' },
      confirmPassword: PW,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const sameOrigin = await admin.post('/api/settings/backend-connection/test', {
      provider: 'supabase', config: { supabaseUrl: 'https://localhost:9', supabaseAnonKey: '' },
    });
    assert.equal(sameOrigin.status, 200, 'same origin reuses stored key without confirm');
    const moved = await admin.post('/api/settings/backend-connection/test', {
      provider: 'supabase', config: { supabaseUrl: 'https://localhost:10', supabaseAnonKey: '' },
    });
    assert.equal(moved.status, 401);
    assert.equal(moved.data.code, 'PASSWORD_CONFIRM_REQUIRED');
    const movedWrongPw = await admin.post('/api/settings/backend-connection/test', {
      provider: 'supabase', config: { supabaseUrl: 'https://localhost:10', supabaseAnonKey: '' }, confirmPassword: 'wrong-password',
    });
    assert.equal(movedWrongPw.status, 401);
    const movedConfirmed = await admin.post('/api/settings/backend-connection/test', {
      provider: 'supabase', config: { supabaseUrl: 'https://localhost:10', supabaseAnonKey: '' }, confirmPassword: PW,
    });
    assert.equal(movedConfirmed.status, 200, 'password confirm authorises the new destination');

    // (3b) Codes bridge URL change with a stored token needs confirm/re-entry.
    assert.equal((await admin.put('/api/codes/settings', { bridgeUrl: 'http://127.0.0.1:9', bridgeToken: 'bridge-tok-1' })).status, 200);
    const bridgeMoved = await admin.put('/api/codes/settings', { bridgeUrl: 'http://127.0.0.1:10' });
    assert.equal(bridgeMoved.status, 401);
    assert.equal(bridgeMoved.data.code, 'PASSWORD_CONFIRM_REQUIRED');
    assert.equal((await admin.put('/api/codes/settings', { bridgeUrl: 'http://127.0.0.1:10', confirmPassword: PW })).status, 200);
    assert.equal((await admin.put('/api/codes/settings', { bridgeUrl: 'http://127.0.0.1:11', bridgeToken: 'bridge-tok-2' })).status, 200, 're-entered token needs no confirm');
    assert.equal((await admin.put('/api/codes/settings', { bridgeUrl: 'http://127.0.0.1:11/sub' })).status, 200, 'same origin needs no confirm');

    // (4) Restore validate: password header required before inflation.
    assert.equal((await admin.raw('/api/offline/restore/validate', Buffer.from('junk'), 'application/zip')).status, 401);
    assert.equal((await admin.raw('/api/offline/restore/validate', Buffer.from('junk'), 'application/zip', { 'x-confirm-password': PW })).status, 400);

    // (6) Scanner pairing/revoke roles + single-use default.
    await admin.post('/api/auth/users', { name: 'Cash', email: 'c@example.com', password: PW, role: 'cashier', permissions: [], confirmPassword: PW });
    await admin.post('/api/auth/users', { name: 'Mina', email: 'm@example.com', password: PW, role: 'manager', confirmPassword: PW });
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });
    const manager = client(srv.base);
    await manager.post('/api/auth/login', { email: 'm@example.com', password: PW });

    assert.equal((await cashier.post('/api/mobile-scanner/pairing', {})).status, 403, 'cashier cannot create pairings');
    const pairing = await manager.post('/api/mobile-scanner/pairing', {});
    assert.equal(pairing.status, 201, JSON.stringify(pairing.data));
    assert.equal(pairing.data.maxUses, 1, 'single-use by default');
    assert.equal((await manager.post('/api/mobile-scanner/pairing', { maxUses: 5 })).status, 403, 'manager cannot override to multi-use');
    assert.equal((await manager.post('/api/mobile-scanner/pairing', { minutes: 1440 })).status, 403, 'manager cannot extend pairing lifetime');
    assert.equal((await admin.put('/api/mobile-scanner/config', { maxUses: 3 })).status, 200);
    const multi = await manager.post('/api/mobile-scanner/pairing', {});
    assert.equal(multi.data.maxUses, 3, 'multi-use via admin setting');
    assert.equal((await admin.put('/api/mobile-scanner/config', { maxUses: 1 })).status, 200);

    const anon = client(srv.base);
    const claim = await anon.post('/api/mobile-scanner/claim', { pairToken: pairing.data.pairToken, deviceName: 'SecB Phone' });
    assert.equal(claim.status, 201, JSON.stringify(claim.data));
    assert.equal((await cashier.del(`/api/mobile-scanner/devices/${claim.data.deviceId}`)).status, 403, 'cashier cannot revoke');
    assert.equal((await manager.del(`/api/mobile-scanner/devices/${claim.data.deviceId}`)).status, 200);

    // (5) Audit: credit adjustment, portal link, export, drawer, dena payout.
    const cust = (await admin.post('/api/customers', { name: 'Sita', phone: '9800000002' })).data;
    assert.equal((await admin.post(`/api/customers/${cust.id}/credit-adjustment`, { amount: 250, reason: 'opening due' })).status, 201);
    assert.equal((await admin.get(`/api/customers/${cust.id}/portal-link`)).status, 200);
    assert.equal((await admin.get('/api/invoices/export.csv')).status, 200);
    await admin.post('/api/print/drawer', {}); // 503 without printer — attempt still audited

    const shirt = (await admin.post('/api/products', { barcode: '3000000000099', name: 'Shirt', purchasePrice: 500, sellingPrice: 1000, stock: 10 })).data;
    const sale = await admin.post('/api/invoices', {
      items: [{ productId: shirt.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 1000,
      customerName: 'Sita', customerPhone: '9800000002',
    });
    assert.equal(sale.status, 201, JSON.stringify(sale.data));
    const ret = await admin.post('/api/invoices', {
      items: [], returns: [{ invoiceId: sale.data.id, items: [{ invoiceItemId: sale.data.items[0].id, quantity: 1 }] }],
      refundMode: 'CREDIT', confirmPassword: PW, customerName: 'Sita', customerPhone: '9800000002',
    });
    assert.equal(ret.status, 201, JSON.stringify(ret.data));
    const pay = await admin.post(`/api/customers/${cust.id}/dena-baki-pay`, { amount: 400, method: 'CASH' });
    assert.equal(pay.status, 200, JSON.stringify(pay.data));

    // Audit writes are fire-and-forget; poll briefly.
    const wanted = [
      'settings.backend-secret-new-destination', 'codes.bridge-secret-new-destination',
      'backup.restore-validate', 'mobile-scanner.pairing-create', 'mobile-scanner.device-revoke',
      'customer.credit-adjustment', 'customer.portal-link-mint', 'export.invoices',
      'cash-drawer.open', 'customer.dena-baki-payout',
    ];
    let actions = [];
    for (let i = 0; i < 20; i++) {
      const res = await admin.get('/api/audit?limit=200');
      actions = (res.data.entries || []).map((e) => e.action);
      if (wanted.every((w) => actions.includes(w))) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    for (const w of wanted) assert.ok(actions.includes(w), `audit missing ${w}; got ${[...new Set(actions)].join(', ')}`);
  } finally {
    srv.stop();
  }
});
