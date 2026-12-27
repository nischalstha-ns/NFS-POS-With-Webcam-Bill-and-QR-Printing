// Backend Connection settings: config validation, key masking, honest probe
// interpretation (mock fetch — no real Supabase/Firebase calls), and API
// permissions (admin-only, password-confirmed save, cashier never sees keys).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const {
  validateBackendConfig,
  maskedBackendConfig,
  mergeWithStored,
  interpretSupabase,
  interpretFirebase,
  interpretCustom,
  probeBackend,
} = require('../src/lib/backendConnection');

const PW = 'correct-horse-battery';

test('validateBackendConfig: per-provider rules and SSRF guards', () => {
  assert.deepEqual(validateBackendConfig('local', { junk: 1 }), {});
  assert.throws(() => validateBackendConfig('nope', {}), /Unknown backend provider/);

  const sb = validateBackendConfig('supabase', {
    supabaseUrl: 'https://abc.supabase.co/',
    supabaseAnonKey: 'anon-key-123456',
    firebaseApiKey: 'must-not-carry-over',
  });
  assert.deepEqual(sb, { supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon-key-123456' });
  assert.throws(() => validateBackendConfig('supabase', { supabaseUrl: 'http://abc.supabase.co', supabaseAnonKey: 'k' }), /https/);
  assert.throws(() => validateBackendConfig('supabase', { supabaseUrl: 'https://abc.supabase.co' }), /key is required/);
  assert.throws(
    () => validateBackendConfig('supabase', { supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'x.service_role.y' }),
    /service_role/
  );

  const fb = validateBackendConfig('firebase', { firebaseProjectId: 'nfs-pos-123', firebaseApiKey: 'AIza-test' });
  assert.deepEqual(fb, { firebaseProjectId: 'nfs-pos-123', firebaseApiKey: 'AIza-test' });
  assert.throws(() => validateBackendConfig('firebase', { firebaseProjectId: 'Bad_ID!', firebaseApiKey: 'k' }), /project ID/);
  assert.throws(() => validateBackendConfig('firebase', { firebaseProjectId: 'ok-id' }), /API key is required/);

  assert.deepEqual(validateBackendConfig('custom', { customUrl: 'http://192.168.1.10:4000/' }), {
    customUrl: 'http://192.168.1.10:4000',
  });
  assert.throws(() => validateBackendConfig('custom', { customUrl: 'http://169.254.169.254/latest' }), /not allowed/);
  assert.throws(() => validateBackendConfig('custom', { customUrl: 'http://metadata.google.internal/' }), /not allowed/);
  assert.throws(() => validateBackendConfig('custom', { customUrl: 'https://user:pass@example.com' }), /username or password/);
  assert.throws(() => validateBackendConfig('custom', { customUrl: 'ftp://example.com' }), /http/);
});

test('masking + merge: keys never returned whole, blank keeps stored key', () => {
  const masked = maskedBackendConfig('supabase', { supabaseUrl: 'https://a.supabase.co', supabaseAnonKey: 'abcdefgh12345678' });
  assert.equal(masked.supabaseAnonKeyMasked, 'abcd••••••••5678');
  assert.ok(!JSON.stringify(masked).includes('abcdefgh12345678'));
  assert.equal(masked.hasSupabaseAnonKey, true);

  const merged = mergeWithStored('firebase', { firebaseProjectId: 'p-1', firebaseApiKey: '' }, { firebaseApiKey: 'stored-key' });
  assert.equal(merged.firebaseApiKey, 'stored-key');
  const replaced = mergeWithStored('firebase', { firebaseApiKey: 'new-key' }, { firebaseApiKey: 'stored-key' });
  assert.equal(replaced.firebaseApiKey, 'new-key');
});

test('probe interpretation: only a real acceptance counts as ok', () => {
  assert.equal(interpretSupabase(200).ok, true);
  assert.deepEqual(
    [interpretSupabase(401).ok, interpretSupabase(401).reachable],
    [false, true],
    'rejected key is reachable, not connected'
  );
  assert.equal(interpretSupabase(404).ok, false);
  assert.equal(interpretSupabase(500).ok, false);

  assert.equal(interpretFirebase(200).ok, true);
  assert.match(interpretFirebase(400, '{"error":{"message":"API_KEY_INVALID"}}').detail, /rejected the web API key/);
  assert.deepEqual([interpretFirebase(403).ok, interpretFirebase(403).reachable], [false, true]);
  assert.equal(interpretFirebase(404).ok, false);

  assert.equal(interpretCustom(200, '{"status":"ok"}').ok, true);
  assert.equal(interpretCustom(401).ok, false);
  assert.equal(interpretCustom(503).ok, false);
});

const mockFetch = (handler) => async (url, options) => {
  const r = handler(String(url), options || {});
  return { status: r.status, text: async () => r.body || '' };
};

test('probeBackend: supabase/firebase/custom/local with mock fetch', async () => {
  let seenHeaders;
  const sb = await probeBackend(
    'supabase',
    { supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon123' },
    {
      fetchImpl: mockFetch((url, opts) => {
        seenHeaders = opts.headers;
        assert.equal(url, 'https://abc.supabase.co/rest/v1/');
        return { status: 200, body: '{}' };
      }),
    }
  );
  assert.equal(sb.ok, true);
  assert.equal(seenHeaders.apikey, 'anon123');
  assert.equal(typeof sb.latencyMs, 'number');

  const fb = await probeBackend(
    'firebase',
    { firebaseProjectId: 'nfs-pos-123', firebaseApiKey: 'AIza-test' },
    {
      fetchImpl: mockFetch((url) => {
        assert.match(url, /firestore\.googleapis\.com\/v1\/projects\/nfs-pos-123\//);
        assert.match(url, /key=AIza-test/);
        return { status: 403, body: '{}' };
      }),
    }
  );
  assert.equal(fb.ok, false, 'rules-deny is not a confirmed connection');
  assert.equal(fb.reachable, true);

  const calls = [];
  const custom = await probeBackend(
    'custom',
    { customUrl: 'https://pos.example.com' },
    {
      fetchImpl: mockFetch((url) => {
        calls.push(url);
        return url.endsWith('/api/health') ? { status: 200, body: '{"status":"ok"}' } : { status: 404 };
      }),
    }
  );
  assert.deepEqual(calls, ['https://pos.example.com/health', 'https://pos.example.com/api/health']);
  assert.equal(custom.ok, true);

  const down = await probeBackend(
    'custom',
    { customUrl: 'https://pos.example.com' },
    { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } }
  );
  assert.deepEqual([down.ok, down.reachable, down.status], [false, false, null]);

  const local = await probeBackend('local', {}, { localCheck: async () => {} });
  assert.equal(local.ok, true);
  const localDown = await probeBackend('local', {}, { localCheck: async () => { throw new Error('db gone'); } });
  assert.equal(localDown.ok, false);
});

test('backend connection API: admin-only, password save, masked keys, test records result', async () => {
  const srv = await startServer(4199);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const created = await admin.post('/api/settings', { shopName: 'Nischal Fancy Store', address1: 'Tokha', currencyCode: 'NPR' });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.backendProvider, 'local', 'local by default');
    assert.ok(!('backendConfigEnc' in created.data), 'encrypted config never sent');

    // Default view
    const view = await admin.get('/api/settings/backend-connection');
    assert.equal(view.status, 200, JSON.stringify(view.data));
    assert.equal(view.data.provider, 'local');
    assert.equal(view.data.lastTest, null);

    // Save requires password confirm
    const noPw = await admin.put('/api/settings/backend-connection', {
      provider: 'supabase',
      config: { supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon-secret-key-9999' },
    });
    assert.ok([400, 401, 403].includes(noPw.status), `save without password must fail, got ${noPw.status}`);

    const saved = await admin.put('/api/settings/backend-connection', {
      provider: 'supabase',
      config: { supabaseUrl: 'https://abc.supabase.co', supabaseAnonKey: 'anon-secret-key-9999' },
      confirmPassword: PW,
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.provider, 'supabase');
    assert.equal(saved.data.config.hasSupabaseAnonKey, true);
    assert.ok(!JSON.stringify(saved.data).includes('anon-secret-key-9999'), 'key returned masked only');

    // Invalid config rejected
    const bad = await admin.put('/api/settings/backend-connection', {
      provider: 'custom',
      config: { customUrl: 'http://169.254.169.254/' },
      confirmPassword: PW,
    });
    assert.equal(bad.status, 400);

    // Local test succeeds and records (provider switched back first)
    await admin.put('/api/settings/backend-connection', { provider: 'local', config: {}, confirmPassword: PW });
    const tested = await admin.post('/api/settings/backend-connection/test', { provider: 'local', config: {} });
    assert.equal(tested.status, 200, JSON.stringify(tested.data));
    assert.equal(tested.data.ok, true);
    assert.equal(typeof tested.data.latencyMs, 'number');
    const after = await admin.get('/api/settings/backend-connection');
    assert.equal(after.data.lastTest.ok, true, 'status card shows recorded test');

    // Cashier: no access anywhere, and settings payload carries no config
    const mkUser = await admin.post('/api/auth/users', {
      name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier', permissions: [], confirmPassword: PW,
    });
    assert.ok([200, 201].includes(mkUser.status), JSON.stringify(mkUser.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });
    assert.equal((await cashier.get('/api/settings/backend-connection')).status, 403);
    assert.equal(
      (await cashier.put('/api/settings/backend-connection', { provider: 'local', config: {}, confirmPassword: PW })).status,
      403
    );
    assert.equal((await cashier.post('/api/settings/backend-connection/test', { provider: 'local', config: {} })).status, 403);
    const cashierSettings = await cashier.get('/api/settings');
    assert.ok(!('backendConfigEnc' in cashierSettings.data), 'cashier never receives encrypted config');

    // Anonymous: nothing
    const anon = client(srv.base);
    assert.equal((await anon.get('/api/settings/backend-connection')).status, 401);
  } finally {
    srv.stop();
  }
});
