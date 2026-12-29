// Wireless mobile scanner: core state machine + WS frame codec unit tests,
// an in-process HTTP/WS test of the route module with an injected scanner,
// and a full integration flow against the real server. The integration part
// self-skips while server.js has not wired /api/mobile-scanner yet (404 on
// the probe); once wired it runs the whole pairing -> claim -> scan ->
// events -> revoke path, including both WebSocket roles.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { createMobileScanner } = require('../src/lib/mobileScanner');
const { lookupScanCode, minimalProduct } = require('../src/lib/scanLookup');
const { acceptKey, encodeFrame, decodeFrame, FrameParser, attachUpgrade, OPCODES } = require('../src/lib/wsServer');
const { startServer, client } = require('./helpers');

const PRODUCT = {
  id: 7,
  name: 'Scanner Widget',
  sku: 'WID-7',
  barcode: '8901234567890',
  nfsCode: 'NFS-007',
  sellingPrice: 250,
  purchasePrice: 140,
  stock: 9,
  imageFile: 'widget.png',
  variants: [
    { id: 71, size: 'L', color: 'Red', barcode: '8901234567891', sellingPrice: 300, stock: 3 },
    { id: 72, size: 'M', color: 'Blue', barcode: null, sellingPrice: null, stock: 5 },
  ],
};

function fakeLookup(code) {
  if (code === PRODUCT.barcode || code === PRODUCT.sku || code === PRODUCT.nfsCode) {
    return Promise.resolve({ product: PRODUCT });
  }
  const variant = PRODUCT.variants.find((v) => v.barcode === code);
  if (variant) {
    return Promise.resolve({ product: PRODUCT, variant, variantId: variant.id, variantLabel: 'Size L · Red' });
  }
  return Promise.resolve(null);
}

// Scanner with a controllable clock and no disk persistence.
function makeScanner(opts = {}) {
  let t = 1_700_000_000_000;
  const scanner = createMobileScanner({
    now: () => t,
    lookup: fakeLookup,
    persistPath: false,
    ...opts,
  });
  return { scanner, advance: (ms) => (t += ms) };
}

function pairAndClaim(scanner, deviceName = 'Phone A') {
  const { pairToken } = scanner.createPairing();
  return scanner.claim(pairToken, deviceName);
}

// ---------------------------------------------------------------- core ---

test('pairing -> claim -> session validates; devices list carries no token hashes', () => {
  const { scanner } = makeScanner();
  const { pairToken, expiresAt, maxUses } = scanner.createPairing();
  assert.ok(pairToken.length >= 24);
  assert.equal(maxUses, 1);
  assert.ok(Date.parse(expiresAt) > 0);

  const claim = scanner.claim(pairToken, 'Counter Phone');
  assert.ok(claim.deviceId);
  assert.ok(claim.sessionToken.length >= 32);
  assert.notEqual(claim.sessionToken, pairToken);

  const device = scanner.validateSession(claim.sessionToken);
  assert.equal(device.id, claim.deviceId);
  assert.equal(device.name, 'Counter Phone');
  assert.equal(device.expired, false);

  const listed = scanner.listDevices();
  assert.equal(listed.length, 1);
  assert.equal(JSON.stringify(listed).includes('sessionHash'), false);
  assert.equal(JSON.stringify(listed).includes(claim.sessionToken), false);

  // Single-use by default: the same pairing token cannot claim twice.
  assert.throws(() => scanner.claim(pairToken, 'Second'), (e) => e.status === 401);
  assert.throws(() => scanner.claim('not-a-token', 'X'), (e) => e.status === 401);
  assert.equal(scanner.validateSession('bogus'), null);
});

test('pairing token expires after the configured minutes', () => {
  const { scanner, advance } = makeScanner();
  const { pairToken } = scanner.createPairing(); // default 10 min
  advance(10 * 60_000 + 1);
  assert.throws(() => scanner.claim(pairToken, 'Late Phone'), (e) => e.status === 410 && e.code === 'PAIRING_EXPIRED');

  const custom = scanner.createPairing({ minutes: 2 });
  advance(60_000);
  assert.ok(scanner.claim(custom.pairToken, 'In Time').sessionToken);
});

test('maxUses > 1 pairs several devices from one QR; each scans independently', async () => {
  const { scanner } = makeScanner();
  const { pairToken } = scanner.createPairing({ maxUses: 2 });
  const a = scanner.claim(pairToken, 'Phone A');
  const b = scanner.claim(pairToken, 'Phone B');
  assert.notEqual(a.deviceId, b.deviceId);
  assert.throws(() => scanner.claim(pairToken, 'Phone C'), (e) => e.status === 401);
  assert.equal(scanner.listDevices().length, 2);

  // Same code from two devices inside the cooldown is NOT a duplicate.
  assert.equal((await scanner.handleScan(a.sessionToken, PRODUCT.barcode)).status, 'ok');
  assert.equal((await scanner.handleScan(b.sessionToken, PRODUCT.barcode)).status, 'ok');
});

test('device session expires after sessionHours', async () => {
  const { scanner, advance } = makeScanner();
  scanner.setConfig({ sessionHours: 0.05 }); // 3 minutes
  const claim = pairAndClaim(scanner);
  assert.ok(scanner.validateSession(claim.sessionToken));
  advance(3 * 60_000 + 1);
  assert.equal(scanner.validateSession(claim.sessionToken), null);
  await assert.rejects(() => scanner.handleScan(claim.sessionToken, PRODUCT.barcode), (e) => e.status === 401);
  assert.equal(scanner.listDevices()[0].expired, true);
});

test('revoke kills the session, notifies listeners, and is idempotent-safe', async () => {
  const { scanner } = makeScanner();
  const claim = pairAndClaim(scanner);
  const revoked = [];
  scanner.onRevoke((id) => revoked.push(id));

  assert.equal(scanner.revokeDevice(claim.deviceId), true);
  assert.deepEqual(revoked, [claim.deviceId]);
  assert.equal(scanner.validateSession(claim.sessionToken), null);
  assert.equal(scanner.listDevices().length, 0);
  assert.equal(scanner.revokeDevice(claim.deviceId), false);
  await assert.rejects(() => scanner.handleScan(claim.sessionToken, PRODUCT.barcode), (e) => e.status === 401);
});

test('scan hit broadcasts a minimal product event; variant pins price/stock', async () => {
  const { scanner } = makeScanner();
  const claim = pairAndClaim(scanner);
  const seen = [];
  scanner.subscribe((e) => seen.push(e));

  const hit = await scanner.handleScan(claim.sessionToken, PRODUCT.barcode);
  assert.equal(hit.status, 'ok');
  assert.equal(hit.type, 'scan');
  assert.equal(hit.seq, 1);
  assert.equal(hit.deviceId, claim.deviceId);
  assert.equal(hit.product.name, 'Scanner Widget');
  assert.equal(hit.product.price, 250);
  assert.equal(hit.product.stock, 9);
  assert.equal('purchasePrice' in hit.product, false);
  assert.equal(seen.length, 1);
  assert.equal(seen[0], hit);

  const variantHit = await scanner.handleScan(claim.sessionToken, '8901234567891');
  assert.equal(variantHit.status, 'ok');
  assert.equal(variantHit.variantId, 71);
  assert.equal(variantHit.product.price, 300); // variant override
  assert.equal(variantHit.product.stock, 3);
  assert.equal(variantHit.product.size, 'L');
  assert.equal(variantHit.product.color, 'Red');
});

test('duplicate protection: same device+code inside cooldown emits no event', async () => {
  const { scanner, advance } = makeScanner();
  const claim = pairAndClaim(scanner);
  const seen = [];
  scanner.subscribe((e) => seen.push(e));

  assert.equal((await scanner.handleScan(claim.sessionToken, PRODUCT.barcode)).status, 'ok');
  const dup = await scanner.handleScan(claim.sessionToken, PRODUCT.barcode);
  assert.equal(dup.status, 'duplicate');
  assert.equal(dup.seq, undefined);
  assert.equal(seen.length, 1, 'duplicate must not broadcast');
  assert.equal(scanner.eventsSince(0).events.length, 1);

  // A different code inside the cooldown is fine.
  assert.equal((await scanner.handleScan(claim.sessionToken, PRODUCT.sku)).status, 'ok');

  // After the cooldown (default 1500 ms) the same code scans again.
  advance(1501);
  const again = await scanner.handleScan(claim.sessionToken, PRODUCT.barcode);
  assert.equal(again.status, 'ok');
  assert.equal(again.seq, 3);
});

test('unknown code broadcasts a scan-error event and returns status unknown', async () => {
  const { scanner } = makeScanner();
  const claim = pairAndClaim(scanner);
  const seen = [];
  scanner.subscribe((e) => seen.push(e));

  const miss = await scanner.handleScan(claim.sessionToken, '0000000000000');
  assert.equal(miss.status, 'unknown');
  assert.equal(miss.type, 'scan-error');
  assert.equal(miss.product, null);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].type, 'scan-error');
});

test('per-device rate limit caps scans per minute and recovers', async () => {
  const { scanner, advance } = makeScanner({ rateLimitPerMinute: 3 });
  scanner.setConfig({ duplicateCooldownMs: 0 });
  const claim = pairAndClaim(scanner);

  for (let i = 0; i < 3; i++) {
    assert.equal((await scanner.handleScan(claim.sessionToken, `CODE-${i}`)).status, 'unknown');
  }
  const limited = await scanner.handleScan(claim.sessionToken, 'CODE-4');
  assert.equal(limited.status, 'rate-limited');
  assert.ok(limited.retryAfterMs > 0);
  assert.equal(scanner.eventsSince(0).events.length, 3, 'rate-limited scan emits no event');

  advance(61_000);
  assert.equal((await scanner.handleScan(claim.sessionToken, 'CODE-5')).status, 'unknown');
});

test('event ring buffer keeps the last 100 with monotonic seq for polling', async () => {
  const { scanner } = makeScanner({ rateLimitPerMinute: 1000 });
  scanner.setConfig({ duplicateCooldownMs: 0 });
  const claim = pairAndClaim(scanner);
  for (let i = 1; i <= 105; i++) await scanner.handleScan(claim.sessionToken, `RING-${i}`);

  const all = scanner.eventsSince(0);
  assert.equal(all.lastSeq, 105);
  assert.equal(all.events.length, 100);
  assert.equal(all.events[0].seq, 6);
  const tail = scanner.eventsSince(100);
  assert.deepEqual(tail.events.map((e) => e.seq), [101, 102, 103, 104, 105]);
  assert.equal(scanner.eventsSince(105).events.length, 0);
});

test('config get/set validates keys and ranges', () => {
  const { scanner } = makeScanner();
  assert.deepEqual(scanner.getConfig(), {
    duplicateCooldownMs: 1500,
    sessionHours: 12,
    pairingMinutes: 10,
    maxUses: 1,
  });
  const updated = scanner.setConfig({ duplicateCooldownMs: 800, maxUses: 3 });
  assert.equal(updated.duplicateCooldownMs, 800);
  assert.equal(updated.maxUses, 3);
  assert.equal(updated.sessionHours, 12, 'untouched keys keep their values');

  for (const bad of [{ nope: 1 }, { duplicateCooldownMs: -1 }, { duplicateCooldownMs: 1.5 }, { sessionHours: 0 }, { maxUses: 0 }, {}]) {
    assert.throws(() => scanner.setConfig(bad), (e) => e.status === 400, JSON.stringify(bad));
  }
  assert.throws(() => scanner.createPairing({ maxUses: 0 }), (e) => e.status === 400);
  assert.throws(() => scanner.createPairing({ minutes: 0 }), (e) => e.status === 400);
});

test('handleScan rejects bad sessions and bad codes', async () => {
  const { scanner } = makeScanner();
  const claim = pairAndClaim(scanner);
  await assert.rejects(() => scanner.handleScan('bogus', PRODUCT.barcode), (e) => e.status === 401);
  await assert.rejects(() => scanner.handleScan(claim.sessionToken, '   '), (e) => e.status === 400);
  await assert.rejects(() => scanner.handleScan(claim.sessionToken, 'x'.repeat(513)), (e) => e.status === 400);
});

test('persistence: hashed tokens survive a restart, raw tokens never hit disk', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-scanner-'));
  const persistPath = path.join(dir, 'mobile-scanner.json');
  try {
    const first = createMobileScanner({ lookup: fakeLookup, persistPath });
    first.setConfig({ duplicateCooldownMs: 42 });
    const claim = pairAndClaim(first, 'Persisted Phone');
    const spare = first.createPairing(); // unclaimed pairing also persists

    const onDisk = fs.readFileSync(persistPath, 'utf8');
    assert.equal(onDisk.includes(claim.sessionToken), false, 'raw session token must not be stored');
    assert.equal(onDisk.includes(spare.pairToken), false, 'raw pairing token must not be stored');

    const second = createMobileScanner({ lookup: fakeLookup, persistPath });
    assert.equal(second.getConfig().duplicateCooldownMs, 42);
    assert.equal(second.validateSession(claim.sessionToken).name, 'Persisted Phone');
    assert.ok(second.claim(spare.pairToken, 'Second Phone').sessionToken);

    second.revokeDevice(claim.deviceId);
    const third = createMobileScanner({ lookup: fakeLookup, persistPath });
    assert.equal(third.validateSession(claim.sessionToken), null, 'revocation persists');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------ scanLookup ---

test('minimalProduct: variant overrides, never purchasePrice', () => {
  const plain = minimalProduct(PRODUCT, null);
  assert.deepEqual(Object.keys(plain).sort(), [
    'barcode', 'color', 'id', 'imageFile', 'name', 'nfsCode', 'price', 'size', 'sku', 'stock', 'variantId', 'variantLabel',
  ]);
  assert.equal(plain.price, 250);
  assert.equal(plain.size, null);

  const variant = minimalProduct(PRODUCT, PRODUCT.variants[0]);
  assert.equal(variant.price, 300);
  assert.equal(variant.stock, 3);
  assert.equal(variant.variantLabel, 'Size L · Red');

  // Variant without its own price falls back to the product price.
  assert.equal(minimalProduct(PRODUCT, PRODUCT.variants[1]).price, 250);
  assert.equal(minimalProduct(null, null), null);
});

test('lookupScanCode replicates /products/scan precedence with a stub prisma', async () => {
  const calls = [];
  const stub = {
    product: {
      findUnique: async ({ where }) => {
        calls.push(where);
        if (where.barcode === PRODUCT.barcode) return PRODUCT;
        if (where.sku === PRODUCT.sku) return PRODUCT;
        if (where.nfsCode === PRODUCT.nfsCode) return PRODUCT;
        if (where.id === PRODUCT.id) return PRODUCT;
        return null;
      },
    },
    productVariant: {
      findUnique: async ({ where }) =>
        where.barcode === '8901234567891' ? { ...PRODUCT.variants[0], product: PRODUCT } : null,
    },
  };

  assert.equal((await lookupScanCode(PRODUCT.barcode, stub)).product.id, 7);
  assert.equal((await lookupScanCode(PRODUCT.sku, stub)).product.id, 7);

  const variantHit = await lookupScanCode('8901234567891', stub);
  assert.equal(variantHit.variantId, 71);
  assert.equal(variantHit.variantLabel, 'Size L · Red');
  assert.equal(variantHit.variant.size, 'L');
  assert.equal(variantHit.product.id, 7);

  assert.equal((await lookupScanCode('NFS-007', stub)).product.id, 7);
  assert.equal((await lookupScanCode('{"nfs":"NFS-007"}', stub)).product.id, 7);
  assert.equal((await lookupScanCode('https://shop.example/p?productId=7', stub)).product.id, 7);
  assert.equal(await lookupScanCode('nope-not-a-code', stub), null);
  assert.equal(await lookupScanCode('', stub), null);
  assert.equal(await lookupScanCode('x'.repeat(513), stub), null);
});

// ------------------------------------------------------------- ws frames ---

test('acceptKey matches the RFC 6455 example', () => {
  assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
});

test('frame encode/decode round-trips: text, masked client frame, 16/64-bit lengths', () => {
  const text = decodeFrame(encodeFrame('hello'), { requireMask: false });
  assert.equal(text.opcode, OPCODES.TEXT);
  assert.equal(text.payload.toString(), 'hello');
  assert.equal(text.masked, false);

  const masked = decodeFrame(encodeFrame({ type: 'scan', code: '123' }, { mask: Buffer.from([1, 2, 3, 4]) }));
  assert.equal(masked.masked, true);
  assert.deepEqual(JSON.parse(masked.payload.toString()), { type: 'scan', code: '123' });

  const medium = Buffer.alloc(200, 0x61); // forces 16-bit length
  assert.equal(decodeFrame(encodeFrame(medium), { requireMask: false }).payload.length, 200);

  const large = Buffer.alloc(70_000, 0x62); // forces 64-bit length
  const decodedLarge = decodeFrame(encodeFrame(large), { requireMask: false, maxPayload: 100_000 });
  assert.equal(decodedLarge.payload.length, 70_000);
  assert.ok(decodedLarge.payload.equals(large));

  // Incomplete input waits for more bytes instead of throwing.
  const frame = encodeFrame('partial');
  assert.equal(decodeFrame(frame.subarray(0, 4), { requireMask: false }), null);
});

test('frame parser enforces masking, payload cap, and control-frame rules', () => {
  assert.throws(() => decodeFrame(encodeFrame('unmasked')), (e) => e.code === 1002);
  assert.throws(
    () => decodeFrame(encodeFrame(Buffer.alloc(100)), { requireMask: false, maxPayload: 10 }),
    (e) => e.code === 1009
  );
  const fragmentedPing = encodeFrame('x', { opcode: OPCODES.PING, fin: false, mask: true });
  assert.throws(() => decodeFrame(fragmentedPing), (e) => e.code === 1002);
});

test('frame parser reassembles fragments and surfaces ping/close', () => {
  const parser = new FrameParser();
  const part1 = encodeFrame('{"type":"scan",', { fin: false, mask: true });
  const ping = encodeFrame('hb', { opcode: OPCODES.PING, mask: true });
  const part2 = encodeFrame('"code":"123"}', { opcode: OPCODES.CONTINUATION, mask: true });

  assert.deepEqual(parser.push(part1), []);
  const events = parser.push(Buffer.concat([ping, part2])); // control frame interleaves
  assert.equal(events[0].type, 'ping');
  assert.equal(events[1].type, 'message');
  assert.equal(events[1].text, '{"type":"scan","code":"123"}');

  const closePayload = Buffer.alloc(2);
  closePayload.writeUInt16BE(4401, 0);
  const closeEvents = parser.push(encodeFrame(closePayload, { opcode: OPCODES.CLOSE, mask: true }));
  assert.equal(closeEvents[0].type, 'close');
  assert.equal(closeEvents[0].code, 4401);
});

// Minimal raw WebSocket client (masked frames, auto-pong) for live tests.
function wsClient(port, wsPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: wsPath,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': Buffer.from('0123456789abcdef').toString('base64'),
        ...headers,
      },
    });
    req.on('error', reject);
    req.on('upgrade', (res, socket, head) => {
      const parser = new FrameParser({ requireMask: false, maxPayload: 1024 * 1024 });
      const messages = [];
      const waiters = [];
      let closeCode = null;
      const closeWaiters = [];

      const deliver = (msg) => {
        messages.push(msg);
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].pred(msg)) {
            waiters[i].resolve(msg);
            waiters.splice(i, 1);
          }
        }
      };
      const onData = (chunk) => {
        for (const event of parser.push(chunk)) {
          if (event.type === 'message') {
            try {
              deliver(JSON.parse(event.text));
            } catch {
              deliver(event.text);
            }
          } else if (event.type === 'ping') {
            socket.write(encodeFrame(event.data, { opcode: OPCODES.PONG, mask: true }));
          } else if (event.type === 'close') {
            closeCode = event.code;
            for (const resolveClose of closeWaiters.splice(0)) resolveClose(closeCode);
          }
        }
      };
      socket.on('data', onData);
      socket.on('error', () => {});
      if (head && head.length) onData(head);

      resolve({
        statusCode: res.statusCode,
        messages,
        send: (obj) => socket.write(encodeFrame(JSON.stringify(obj), { mask: true })),
        waitFor: (pred, timeoutMs = 5000) =>
          new Promise((resWait, rejWait) => {
            const found = messages.find(pred);
            if (found) return resWait(found);
            const timer = setTimeout(() => rejWait(new Error(`timed out waiting for WS message; got ${JSON.stringify(messages)}`)), timeoutMs);
            waiters.push({
              pred,
              resolve: (m) => {
                clearTimeout(timer);
                resWait(m);
              },
            });
          }),
        waitClose: (timeoutMs = 5000) =>
          new Promise((resWait, rejWait) => {
            if (closeCode !== null) return resWait(closeCode);
            const timer = setTimeout(() => rejWait(new Error('timed out waiting for WS close')), timeoutMs);
            closeWaiters.push((code) => {
              clearTimeout(timer);
              resWait(code);
            });
          }),
        close: () => socket.destroy(),
      });
    });
    req.end();
  });
}

test('wsServer live: upgrade handshake, echo, heartbeat ping/pong', async () => {
  const server = http.createServer((req, res) => res.end('ok'));
  let serverWs = null;
  attachUpgrade(server, '/ws', (ws) => {
    serverWs = ws;
    ws.on('message', (msg) => ws.send({ echo: JSON.parse(msg) }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const ws = await wsClient(port, '/ws');
    assert.equal(ws.statusCode, 101);
    ws.send({ hello: 'scanner' });
    assert.deepEqual(await ws.waitFor((m) => m.echo), { echo: { hello: 'scanner' } });

    // Heartbeat: mark dead, ping, client's pong revives.
    serverWs.isAlive = false;
    serverWs.ping();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(serverWs.isAlive, true);
    ws.close();
  } finally {
    serverWs?.terminate();
    await new Promise((r) => server.close(r));
  }
});

// ------------------------------------------- route module (in-process) ---

test('route module: claim/scan/me over HTTP and scanner WS, revoke closes socket', async () => {
  const express = require('express');
  const { createMobileScannerModule } = require('../src/routes/mobileScanner');
  const { scanner } = makeScanner();
  const mod = createMobileScannerModule(scanner);
  const app = express();
  app.use(express.json());
  app.use('/api/mobile-scanner', mod.router);
  const server = http.createServer(app);
  mod.attachWebSocket(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/mobile-scanner`;
  const port = server.address().port;
  let ws;
  try {
    const { pairToken } = scanner.createPairing();
    const claimRes = await fetch(`${base}/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pairToken, deviceName: 'Route Phone' }),
    });
    assert.equal(claimRes.status, 201);
    const claim = await claimRes.json();
    assert.ok(claim.sessionToken);

    const me = await fetch(`${base}/me`, { headers: { 'x-scanner-session': claim.sessionToken } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).device.name, 'Route Phone');
    assert.equal((await fetch(`${base}/me`)).status, 401);

    const scan = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-scanner-session': claim.sessionToken },
      body: JSON.stringify({ code: PRODUCT.barcode }),
    });
    assert.equal(scan.status, 200);
    assert.equal((await scan.json()).status, 'ok');

    // Scanner WS: auth, scan (different code to dodge the cooldown), revoke.
    ws = await wsClient(port, '/api/mobile-scanner/ws');
    ws.send({ type: 'auth', role: 'scanner', sessionToken: claim.sessionToken });
    const authOk = await ws.waitFor((m) => m.type === 'auth-ok');
    assert.equal(authOk.role, 'scanner');
    ws.send({ type: 'scan', code: 'unknown-ws-code' });
    const result = await ws.waitFor((m) => m.type === 'scan-result');
    assert.equal(result.status, 'unknown');

    // POS role without a session cookie is refused with 4401.
    const posWs = await wsClient(port, '/api/mobile-scanner/ws');
    posWs.send({ type: 'auth', role: 'pos' });
    assert.equal(await posWs.waitClose(), 4401);
    posWs.close();

    scanner.revokeDevice(claim.deviceId);
    assert.equal(await ws.waitClose(), 4403, 'revoked device socket is closed');
  } finally {
    ws?.close();
    await new Promise((r) => server.close(r));
  }
});

// ----------------------------------------------------------- integration ---

let srv;
let admin;
let wired = false;
const PW = 'mobile-scanner-pass-1';
const uniq = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

test.before(async () => {
  srv = await startServer(0);
  admin = client(srv.base);
  const reg = await admin.post('/api/auth/register', { name: 'Owner', email: 'scanner-owner@example.com', password: PW });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  assert.equal((await admin.post('/api/auth/login', { email: 'scanner-owner@example.com', password: PW })).status, 200);
  const probe = await admin.get('/api/mobile-scanner/devices');
  wired = probe.status !== 404;
  if (!wired) console.log('mobile-scanner routes not wired into server.js yet — integration tests will skip');
});
test.after(() => srv?.stop());

test('integration: pairing -> claim -> scan -> events -> config -> revoke (HTTP + WS)', async (t) => {
  if (!wired) return t.skip('server.js does not mount /api/mobile-scanner yet');

  const barcode = `MS${uniq}A`;
  const barcode2 = `MS${uniq}B`;
  for (const [code, name] of [[barcode, 'Mobile Scan Item A'], [barcode2, 'Mobile Scan Item B']]) {
    const created = await admin.post('/api/products', {
      barcode: code, name, purchasePrice: 111, sellingPrice: 222, taxRate: 0, stock: 7,
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
  }

  // Pairing requires a POS session.
  const anon = client(srv.base);
  assert.equal((await anon.post('/api/mobile-scanner/pairing', {})).status, 401);

  const pairing = await admin.post('/api/mobile-scanner/pairing', {});
  assert.equal(pairing.status, 201, JSON.stringify(pairing.data));
  assert.ok(pairing.data.path.startsWith('/mobile-scanner?pair='));
  assert.ok(pairing.data.pairToken);

  // Claim: wrong token refused, right token issues a session, reuse refused.
  assert.equal((await anon.post('/api/mobile-scanner/claim', { pairToken: 'bogus', deviceName: 'X' })).status, 401);
  const claim = await anon.post('/api/mobile-scanner/claim', { pairToken: pairing.data.pairToken, deviceName: 'Integration Phone' });
  assert.equal(claim.status, 201, JSON.stringify(claim.data));
  assert.ok(claim.data.sessionToken);
  assert.equal(
    (await anon.post('/api/mobile-scanner/claim', { pairToken: pairing.data.pairToken, deviceName: 'Again' })).status,
    401
  );
  const sessionHeader = { 'x-scanner-session': claim.data.sessionToken };

  const me = await anon.get('/api/mobile-scanner/me', sessionHeader);
  assert.equal(me.status, 200);
  assert.equal(me.data.device.name, 'Integration Phone');

  // Scan hit + duplicate + unknown over HTTP.
  const hit = await anon.post('/api/mobile-scanner/scan', { code: barcode }, sessionHeader);
  assert.equal(hit.status, 200, JSON.stringify(hit.data));
  assert.equal(hit.data.status, 'ok');
  assert.equal(hit.data.product.name, 'Mobile Scan Item A');
  assert.equal(hit.data.product.price, 222);
  assert.equal('purchasePrice' in hit.data.product, false);
  assert.equal(JSON.stringify(hit.data).includes('purchasePrice'), false);

  const dup = await anon.post('/api/mobile-scanner/scan', { code: barcode }, sessionHeader);
  assert.equal(dup.data.status, 'duplicate');

  const miss = await anon.post('/api/mobile-scanner/scan', { code: `MS${uniq}UNKNOWN` }, sessionHeader);
  assert.equal(miss.data.status, 'unknown');

  // Polling fallback sees both events; since=lastSeq is empty.
  const events = await admin.get('/api/mobile-scanner/events?since=0');
  assert.equal(events.status, 200);
  const types = events.data.events.map((e) => e.type);
  assert.ok(types.includes('scan') && types.includes('scan-error'));
  const drained = await admin.get(`/api/mobile-scanner/events?since=${events.data.lastSeq}`);
  assert.equal(drained.data.events.length, 0);

  // Devices list + config round-trip (restored afterwards: config persists).
  const devices = await admin.get('/api/mobile-scanner/devices');
  assert.equal(devices.status, 200);
  assert.ok(devices.data.devices.some((d) => d.id === claim.data.deviceId));
  assert.equal(typeof devices.data.connected, 'number');
  const originalCooldown = devices.data.config.duplicateCooldownMs;
  const cfg = await admin.put('/api/mobile-scanner/config', { duplicateCooldownMs: 0 });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
  assert.equal(cfg.data.config.duplicateCooldownMs, 0);
  assert.equal((await admin.put('/api/mobile-scanner/config', { duplicateCooldownMs: -5 })).status, 400);
  await admin.put('/api/mobile-scanner/config', { duplicateCooldownMs: originalCooldown });

  // WebSocket: POS (cookie auth) receives the broadcast of a phone scan.
  const port = Number(new URL(srv.base).port);
  const posWs = await wsClient(port, '/api/mobile-scanner/ws', { cookie: admin.cookie() });
  posWs.send({ type: 'auth', role: 'pos' });
  assert.equal((await posWs.waitFor((m) => m.type === 'auth-ok')).role, 'pos');

  const phoneWs = await wsClient(port, '/api/mobile-scanner/ws');
  phoneWs.send({ type: 'auth', role: 'scanner', sessionToken: claim.data.sessionToken });
  assert.equal((await phoneWs.waitFor((m) => m.type === 'auth-ok')).role, 'scanner');

  phoneWs.send({ type: 'scan', code: barcode2 });
  const scanResult = await phoneWs.waitFor((m) => m.type === 'scan-result');
  assert.equal(scanResult.status, 'ok');
  assert.equal(scanResult.product.barcode, barcode2);
  const broadcast = await posWs.waitFor((m) => m.type === 'scan' && m.code === barcode2);
  assert.equal(broadcast.product.name, 'Mobile Scan Item B');
  assert.equal(broadcast.deviceId, claim.data.deviceId);

  // Unauthenticated POS socket is refused.
  const badWs = await wsClient(port, '/api/mobile-scanner/ws');
  badWs.send({ type: 'auth', role: 'pos' });
  assert.equal(await badWs.waitClose(), 4401);
  badWs.close();

  // Revoke: live socket closed with 4403, HTTP scans refused, list updated.
  const revoked = await admin.del(`/api/mobile-scanner/devices/${claim.data.deviceId}`);
  assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
  assert.equal(await phoneWs.waitClose(), 4403);
  assert.equal((await anon.post('/api/mobile-scanner/scan', { code: barcode }, sessionHeader)).status, 401);
  const after = await admin.get('/api/mobile-scanner/devices');
  assert.equal(after.data.devices.some((d) => d.id === claim.data.deviceId), false);

  posWs.close();
  phoneWs.close();
});
