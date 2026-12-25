// NFS layer regression tests (Phase 2 audit fixes).
// Covers: EAN-13 encoder correctness, async label page, admin-only NFS
// visibility, purchasePrice hiding for cashiers, allocation uniqueness,
// and backfill inside a transaction.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { startServer, client } = require('./helpers');
const { ean13CheckDigit, normalizeEan13, encodeEan13, htmlLabelPage } = require('../src/lib/nfsLabel');

const PW = 'correct-horse-battery';

test('EAN-13 check digit matches known GS1 vectors', () => {
  assert.equal(ean13CheckDigit('590123412345'), '7'); // 5901234123457
  assert.equal(ean13CheckDigit('400638133393'), '1'); // 4006381333931
  assert.equal(normalizeEan13('590123412345'), '5901234123457');
  // A wrong supplied check digit is corrected, not printed.
  assert.equal(normalizeEan13('5901234123450'), '5901234123457');
  // Non-digit input (an NFS code) still normalises to a valid EAN-13.
  const nfs = normalizeEan13('NFS-001');
  assert.match(nfs, /^\d{13}$/);
  assert.equal(nfs[12], ean13CheckDigit(nfs.slice(0, 12)));
});

test('EAN-13 module encoding is 95 modules with guards and centre pattern', () => {
  const bits = encodeEan13('5901234123457');
  assert.equal(bits.length, 95);
  assert.equal(bits.slice(0, 3), '101');
  assert.equal(bits.slice(45, 50), '01010');
  assert.equal(bits.slice(92), '101');
  // First digit 5 -> parity LGGLLG; left digits 901234.
  // L9=0001011 G0=0100111 G1=0110011 L2=0010011 L3=0111101 G4=0011101
  assert.equal(bits.slice(3, 45), '0001011' + '0100111' + '0110011' + '0010011' + '0111101' + '0011101');
  // Right digits 123457 always R: R1 R2 R3 R4 R5 R7
  assert.equal(bits.slice(50, 92), '1100110' + '1101100' + '1000010' + '1011100' + '1001110' + '1000100');
});

test('htmlLabelPage resolves to HTML (not a Promise)', async () => {
  const html = await htmlLabelPage({ nfsCode: 'NFS-001', barcode: '5901234123457', name: 'Shoes <b>', symbol: 'Rs' });
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes('NFS-001'));
  assert.ok(html.includes('Shoes &lt;b&gt;'), 'product name is escaped');
  assert.ok(!html.includes('[object Promise]'));
});

async function adminAndCashier(srv) {
  const admin = client(srv.base);
  await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
  await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
  const created = await admin.post('/api/auth/users', {
    name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier', permissions: [], confirmPassword: PW,
  });
  assert.ok([200, 201].includes(created.status), `create cashier: ${created.status} ${JSON.stringify(created.data)}`);
  const cashier = client(srv.base);
  await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });
  return { admin, cashier };
}

test('NFS codes: allocated on create, admin-only, label page renders, cashier cannot see cost', async () => {
  const srv = await startServer(4191);
  try {
    const { admin, cashier } = await adminAndCashier(srv);
    const p1 = await admin.post('/api/products', {
      barcode: '5901234123457', name: 'Runner Shoes', purchasePrice: 1000, sellingPrice: 2000, stock: 5,
    });
    assert.equal(p1.status, 201, JSON.stringify(p1.data));
    assert.match(p1.data.nfsCode, /^NFS-\d{3,}$/);

    const p2 = await admin.post('/api/products', {
      barcode: '4006381333931', name: 'Sandals', purchasePrice: 500, sellingPrice: 900, stock: 3,
    });
    assert.equal(p2.status, 201, JSON.stringify(p2.data));
    assert.notEqual(p2.data.nfsCode, p1.data.nfsCode, 'codes are unique');

    // Cashier: no nfsCode, no purchasePrice anywhere in the list.
    const list = await cashier.get('/api/products');
    assert.equal(list.status, 200);
    for (const p of list.data) {
      assert.ok(!('nfsCode' in p), 'nfsCode hidden from cashier');
      assert.ok(!('purchasePrice' in p), 'purchasePrice hidden from cashier');
    }

    // Label page: admin gets HTML, cashier is refused.
    const label = await admin.get(`/api/codes/${p1.data.id}/label`);
    assert.equal(label.status, 200);
    const html = Buffer.isBuffer(label.data) ? label.data.toString() : String(label.data);
    assert.ok(html.includes(p1.data.nfsCode), 'label shows NFS code');
    assert.ok(!html.includes('[object Promise]'), 'label is HTML, not a Promise');
    assert.equal((await cashier.get(`/api/codes/${p1.data.id}/label`)).status, 403);
    assert.equal((await cashier.get('/api/codes')).status, 403);
  } finally {
    srv.stop();
  }
});

test('backfillNfs fills missing codes inside its transaction and is idempotent', async () => {
  const srv = await startServer(4192);
  try {
    const { admin } = await adminAndCashier(srv);
    const p = await admin.post('/api/products', {
      barcode: '5901234123457', name: 'Legacy Shoes', purchasePrice: 100, sellingPrice: 200, stock: 1,
    });
    assert.equal(p.status, 201, JSON.stringify(p.data));
    // Simulate a pre-NFS / restored product by clearing its code directly.
    const Database = require('better-sqlite3');
    const db = new Database(srv.dbPath);
    db.prepare('UPDATE Product SET nfsCode = NULL WHERE id = ?').run(p.data.id);
    db.close();

    const script = `
      const { backfillNfs } = require('./src/lib/nfs');
      (async () => {
        const first = await backfillNfs();
        const second = await backfillNfs();
        console.log(JSON.stringify({ first, second }));
      })().catch((e) => { console.error(e); process.exit(1); });
    `;
    const out = execFileSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: `file:${srv.dbPath}` },
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(out.trim().split('\n').pop()), { first: 1, second: 0 });

    const list = await admin.get('/api/products');
    assert.match(list.data[0].nfsCode, /^NFS-\d{3,}$/);
    assert.notEqual(list.data[0].nfsCode, p.data.nfsCode, 'backfilled code is fresh, never the reused old one');
  } finally {
    srv.stop();
  }
});
