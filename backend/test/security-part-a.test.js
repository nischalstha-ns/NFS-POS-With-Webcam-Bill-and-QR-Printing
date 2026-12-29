// Audit 60 part A: first-boot setup token, cashier permission gates,
// session-cookie Secure/SameSite + logout revocation.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client, TEST_SETUP_TOKEN } = require('./helpers');

const PW = 'correct-horse-battery';
let srv;
let admin;
let customerId;

test.before(async () => {
  srv = await startServer(0);
  admin = client(srv.base);
});
test.after(() => srv?.stop());

test('first admin cannot be claimed without the setup token', async () => {
  const anon = client(srv.base);
  const noToken = await anon.post('/api/auth/register', {
    name: 'Attacker', email: 'a@example.com', password: PW, setupToken: '',
  });
  assert.equal(noToken.status, 403);
  assert.equal(noToken.data.code, 'SETUP_TOKEN_REQUIRED');

  const wrong = await anon.post('/api/auth/register', {
    name: 'Attacker', email: 'a@example.com', password: PW, setupToken: 'wrong-token',
  });
  assert.equal(wrong.status, 403);

  // Settings cannot be pre-configured unauthenticated either.
  const settings = await anon.post('/api/settings', { shopName: 'Hijack', address1: 'x' });
  assert.equal(settings.status, 403);
  assert.equal(settings.data.code, 'SETUP_TOKEN_REQUIRED');

  // The real owner, with the token from the log/data folder, onboards.
  const ok = await admin.post('/api/auth/register', {
    name: 'Owner', email: 'o@example.com', password: PW, setupToken: TEST_SETUP_TOKEN,
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  // Step 2 rides the new admin session, no token needed again.
  assert.equal((await admin.post('/api/settings', { shopName: 'S', address1: 'a' })).status, 201);

  const cust = await admin.post('/api/customers', { name: 'Ram', phone: '9800000001', panNumber: '123456789' });
  assert.equal(cust.status, 201, JSON.stringify(cust.data));
  customerId = cust.data.id;
});

async function makeCashier(email, permissions) {
  const mk = await admin.post('/api/auth/users', {
    name: email, email, password: 'cashier-pass-1', role: 'cashier', permissions, confirmPassword: PW,
  });
  assert.equal(mk.status, 201, JSON.stringify(mk.data));
  const c = client(srv.base);
  assert.equal((await c.post('/api/auth/login', { email, password: 'cashier-pass-1' })).status, 200);
  return c;
}

test('cashier without reports/customers permissions gets 403 on bulk + profit views, keeps own till', async () => {
  const cashier = await makeCashier('till@example.com', []);
  const forbidden = [
    '/api/invoices/export.csv',
    '/api/invoices/analytics',
    '/api/invoices/summary',
    '/api/shifts/day-summary',
    '/api/reports/overview',
    '/api/customers',
    '/api/customers/udharo',
    '/api/customers/dena-baki',
    '/api/customers/due-summary',
    '/api/customers/top-due',
    '/api/customers/top-loyalty',
    '/api/customers/overdue',
    `/api/customers/${customerId}/ledger`,
    `/api/customers/${customerId}/history`,
    `/api/customers/${customerId}/due-payments`,
    `/api/customers/${customerId}/portal-link`,
  ];
  for (const url of forbidden) {
    assert.equal((await cashier.get(url)).status, 403, url);
  }

  // Own-till needs still work.
  assert.equal((await cashier.get('/api/shifts/current')).status, 200);
  assert.equal((await cashier.get('/api/auth/me')).status, 200);
  const lookup = await cashier.get('/api/customers/phone/9800000001');
  assert.equal(lookup.status, 200);
  assert.equal(lookup.data.name, 'Ram');
  assert.equal(lookup.data.panNumber, undefined, 'till lookup strips PAN');
  assert.equal(lookup.data.cardUid, undefined);

  // Global search hides customer/supplier sections without the permissions.
  const search = await cashier.get('/api/search?q=Ram');
  assert.equal(search.status, 200);
  assert.deepEqual(search.data.customers, []);
  assert.deepEqual(search.data.suppliers, []);

  // Staff-safe settings: operational fields yes, infrastructure no.
  const settings = await cashier.get('/api/settings');
  assert.equal(settings.status, 200);
  assert.equal(settings.data.shopName, 'S');
  for (const k of ['syncHubUrl', 'syncRole', 'backendProvider', 'terminalProvider', 'reportEmail', 'upiId', 'signatureFile', 'vfCertSubject', 'billStartNumber']) {
    assert.equal(settings.data[k], undefined, `settings.${k} must not reach a cashier`);
  }
});

test('customers permission opens the customer book, not reports/export/profit', async () => {
  const cashier = await makeCashier('book@example.com', ['customers']);
  assert.equal((await cashier.get('/api/customers')).status, 200);
  assert.equal((await cashier.get('/api/customers/udharo')).status, 200);
  assert.equal((await cashier.get(`/api/customers/${customerId}/ledger`)).status, 200);
  assert.equal((await cashier.get('/api/invoices/export.csv')).status, 403);
  assert.equal((await cashier.get('/api/shifts/day-summary')).status, 403);
  const list = await cashier.get('/api/customers');
  assert.equal(list.data[0].cardUid, undefined, 'bulk list strips cardUid');
});

test('bulk sales export carries no buyer PAN column', async () => {
  const res = await admin.get('/api/invoices/export.csv');
  assert.equal(res.status, 200);
  const csv = res.data.toString();
  assert.ok(!csv.includes('Buyer PAN'), csv.split('\r\n')[0]);
  assert.ok(!csv.includes('123456789'));
});

test('logout revokes the token server-side; cookie is Secure on HTTPS, SameSite=Lax always', async () => {
  const c = client(srv.base);
  const login = await c.post('/api/auth/login', { email: 'till@example.com', password: 'cashier-pass-1' });
  assert.equal(login.status, 200);
  const setCookie = (login.headers.getSetCookie?.() || []).join('; ');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.doesNotMatch(setCookie, /;\s*Secure/i, 'plain-HTTP LAN login is not Secure-flagged');

  const stolen = c.cookie();
  assert.equal((await c.get('/api/auth/me')).status, 200);
  assert.equal((await c.post('/api/auth/logout')).status, 204);
  // Replaying the pre-logout cookie (e.g. a copied one) now fails.
  const replay = await fetch(`${srv.base}/api/auth/me`, { headers: { cookie: stolen } });
  assert.equal(replay.status, 401);

  // Same login arriving over HTTPS (forwarded proto) gets a Secure cookie.
  const httpsLogin = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https' },
    body: JSON.stringify({ email: 'till@example.com', password: 'cashier-pass-1' }),
  });
  assert.equal(httpsLogin.status, 200);
  const httpsCookie = (httpsLogin.headers.getSetCookie?.() || []).join('; ');
  assert.match(httpsCookie, /;\s*Secure/i);
  assert.match(httpsCookie, /SameSite=Lax/i);
});
