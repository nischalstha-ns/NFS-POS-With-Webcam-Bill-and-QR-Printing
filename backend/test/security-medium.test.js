// Medium-severity hardening (AUDIT_REPORTS/60): SSRF guard, CSRF Origin
// check, WebSocket Origin + connection cap, ESC/POS control-byte
// sanitisation, CSV formula escaping.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');

const { assertUrlAllowed, classifyIp, safeFetch } = require('../src/lib/ssrf');
const { csrfProtection, originAllowed } = require('../src/lib/csrf');
const { attachUpgrade } = require('../src/lib/wsServer');
const { buildReceiptEscPos, DRAWER_KICK } = require('../src/lib/escposReceipt');
const { csvCell } = require('../src/lib/format');

test('classifyIp: v4, v6, mapped and metadata forms', () => {
  assert.equal(classifyIp('8.8.8.8'), 'public');
  assert.equal(classifyIp('192.168.1.5'), 'private');
  assert.equal(classifyIp('172.31.0.1'), 'private');
  assert.equal(classifyIp('100.64.1.1'), 'private');
  assert.equal(classifyIp('127.0.0.1'), 'loopback');
  assert.equal(classifyIp('169.254.169.254'), 'metadata');
  assert.equal(classifyIp('100.100.100.200'), 'metadata');
  assert.equal(classifyIp('::1'), 'loopback');
  assert.equal(classifyIp('fe80::1'), 'linkLocal');
  assert.equal(classifyIp('fd00:ec2::254'), 'metadata');
  assert.equal(classifyIp('fd12::1'), 'private');
  assert.equal(classifyIp('::ffff:169.254.169.254'), 'linkLocal');
  assert.equal(classifyIp('::ffff:127.0.0.1'), 'loopback');
  assert.equal(classifyIp('64:ff9b::a9fe:a9fe'), 'linkLocal'); // NAT64-embedded 169.254.169.254
  assert.equal(classifyIp('2606:4700:4700::1111'), 'public');
  assert.equal(classifyIp('example.com'), null);
});

test('assertUrlAllowed: metadata/private refused per policy, LAN allowed when opted in', () => {
  for (const bad of [
    'https://169.254.169.254/latest/meta-data/',
    'https://[fd00:ec2::254]/',
    'https://[::ffff:169.254.169.254]/',
    'https://metadata.google.internal/',
    'https://10.0.0.5/hook',
    'https://[::1]/hook',
    'https://user:pass@example.com/hook',
    'ftp://example.com/hook',
  ]) {
    assert.throws(() => assertUrlAllowed(bad, { requireHttps: true }), /not allowed|https|username|valid/, bad);
  }
  assert.throws(() => assertUrlAllowed('http://example.com/hook', { requireHttps: true }), /https/);
  // LAN policy: private/loopback fine, metadata still refused.
  assert.ok(assertUrlAllowed('http://192.168.1.10:9123/print', { allowPrivate: true }));
  assert.ok(assertUrlAllowed('http://127.0.0.1:9123/print', { allowPrivate: true }));
  assert.throws(() => assertUrlAllowed('http://169.254.169.254/', { allowPrivate: true }), /not allowed/);
  assert.throws(() => assertUrlAllowed('http://[fe80::1]/', { allowPrivate: true }), /not allowed/);
});

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('safeFetch: pins DNS, refuses rebinding answers, caps body, refuses redirects by default', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, host: req.headers.host, auth: req.headers.authorization });
    if (req.url === '/redir') { res.writeHead(302, { Location: '/target' }); return res.end(); }
    if (req.url === '/big') { res.writeHead(200); return res.end('x'.repeat(5000)); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  const port = await listen(server);
  try {
    // Hostname resolves (via injected lookup) to the local server: pinned
    // connection still carries the original Host header.
    const lookupImpl = async () => [{ address: '127.0.0.1', family: 4 }];
    const res = await safeFetch(`http://shop.example:${port}/data`, { allowPrivate: true, lookupImpl });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(seen[0].host, `shop.example:${port}`);

    // Rebinding: public name answering with a metadata address is refused
    // before any connection, even under the LAN policy.
    await assert.rejects(
      safeFetch('http://evil.example/', { allowPrivate: true, lookupImpl: async () => [{ address: '169.254.169.254', family: 4 }] }),
      (e) => e.code === 'SSRF_BLOCKED'
    );
    // Mixed public+private answers poison the name under public policy.
    await assert.rejects(
      safeFetch('https://evil.example/', {
        requireHttps: true,
        lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }],
      }),
      (e) => e.code === 'SSRF_BLOCKED'
    );

    // Redirects refused by default (credentialed callers)...
    await assert.rejects(
      safeFetch(`http://127.0.0.1:${port}/redir`, { allowPrivate: true, headers: { Authorization: 'Bearer x' } }),
      (e) => e.code === 'REDIRECT_REFUSED' && e.status === 302
    );
    // ...and followed only on opt-in, same-origin here.
    const followed = await safeFetch(`http://127.0.0.1:${port}/redir`, { allowPrivate: true, maxRedirects: 2 });
    assert.equal(followed.status, 200);

    await assert.rejects(
      safeFetch(`http://127.0.0.1:${port}/big`, { allowPrivate: true, maxBytes: 1024 }),
      (e) => e.code === 'RESPONSE_TOO_LARGE'
    );
  } finally {
    server.close();
  }
});

test('csrf: cross-site Origin blocked, same-origin/no-Origin/API surfaces pass', () => {
  const mw = csrfProtection({ frontendOrigin: 'http://localhost:1994' });
  const run = (req) => {
    let status = null;
    let nexted = false;
    mw({ path: '/api/invoices', method: 'POST', headers: {}, ...req },
      { status: (s) => ({ json: () => { status = s; } }) },
      () => { nexted = true; });
    return { status, nexted };
  };
  assert.equal(run({ headers: { origin: 'https://evil.example', host: '192.168.1.5:1994' } }).status, 403);
  assert.equal(run({ headers: { origin: 'http://192.168.1.5:1994', host: '192.168.1.5:1994' } }).nexted, true);
  // Through the Next proxy the backend Host may be its own name; the
  // forwarded host is the browser-facing one.
  assert.equal(run({ headers: { origin: 'http://192.168.1.5:1994', host: 'backend:4000', 'x-forwarded-host': '192.168.1.5:1994' } }).nexted, true);
  assert.equal(run({ headers: { origin: 'http://localhost:1994', host: 'backend:4000' } }).nexted, true);
  assert.equal(run({ headers: { host: 'backend:4000' } }).nexted, true); // curl / server-to-server
  assert.equal(run({ method: 'GET', headers: { origin: 'https://evil.example', host: 'x' } }).nexted, true);
  assert.equal(run({ path: '/api/webhooks/shopify/1', headers: { origin: 'https://evil.example', host: 'x' } }).nexted, true);
  assert.equal(run({ path: '/api/external/products', headers: { origin: 'https://evil.example', host: 'x' } }).nexted, true);
  assert.equal(run({ headers: { origin: 'null', host: 'x' } }).status, 403);
  assert.equal(run({ headers: { 'sec-fetch-site': 'cross-site', host: 'x' } }).status, 403);
  assert.equal(originAllowed({ origin: 'https://evil.example', host: 'shop:1994' }), false);
});

function wsHandshake(port, { origin, host = `127.0.0.1:${port}` } = {}) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => {
      sock.write(
        'GET /ws HTTP/1.1\r\n' +
        `Host: ${host}\r\n` +
        'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n' +
        (origin ? `Origin: ${origin}\r\n` : '') +
        '\r\n'
      );
    });
    let buf = '';
    sock.on('data', (d) => { buf += d; if (buf.includes('\r\n\r\n')) { resolve({ statusLine: buf.split('\r\n')[0], sock }); } });
    sock.on('error', () => resolve({ statusLine: buf.split('\r\n')[0] || 'error', sock }));
    sock.on('close', () => resolve({ statusLine: buf.split('\r\n')[0] || 'closed', sock }));
  });
}

test('websocket: foreign Origin refused, connection cap enforced', async () => {
  const server = http.createServer();
  const detach = attachUpgrade(server, '/ws', () => {}, { maxConnections: 2, maxPerIp: 2 });
  const port = await listen(server);
  const socks = [];
  try {
    const evil = await wsHandshake(port, { origin: 'https://evil.example' });
    assert.match(evil.statusLine, /403/);
    evil.sock.destroy();

    const a = await wsHandshake(port, { origin: `http://127.0.0.1:${port}` });
    assert.match(a.statusLine, /101/);
    socks.push(a.sock);
    const b = await wsHandshake(port, {}); // no Origin: native client
    assert.match(b.statusLine, /101/);
    socks.push(b.sock);
    const c = await wsHandshake(port, { origin: `http://127.0.0.1:${port}` });
    assert.match(c.statusLine, /503/);
    c.sock.destroy();
  } finally {
    socks.forEach((s) => s.destroy());
    detach();
    server.close();
  }
});

test('escpos: control bytes in serial/unit/HS/PAN fields cannot inject printer commands', () => {
  const shop = {
    shopName: 'Shop', currencySymbol: 'Rs.', currencyCode: 'NPR', panNumber: '123456789',
    vatRegistered: false, gstEnabled: false, exchangeValidityDays: 0, receiptFooter: 'Thanks',
  };
  const invoice = {
    invoiceNumber: 'INV-1', createdAt: new Date(2026, 11, 29), customerName: 'Buyer',
    subtotal: 100, discountAmount: 0, taxAmount: 0, totalAmount: 100, amountPaid: 100,
    changeDue: 0, dueAmount: 0, refundValue: 0, returnValue: 0, creditApplied: 0,
    previousDuePaid: 0, loyaltyDiscount: 0, paymentMethod: 'CARD', status: 'COMPLETED',
    items: [{
      name: 'Shoes', quantity: 1, price: 100, total: 100, taxRate: 0,
      unit: 'pc\x1bp\x00\x19\xfa', hsCode: '64\x1dV\x00',
      serials: [{ serial: 'SN\x1bp\x00\x19\xfa\x1b@' }],
    }],
  };
  const buf = buildReceiptEscPos({ shop, invoice });
  // The only ESC/GS bytes allowed are the renderer's own commands; the
  // injected drawer-kick sequence must not appear anywhere.
  assert.equal(buf.indexOf(DRAWER_KICK), -1, 'injected drawer kick present');
  assert.ok(!buf.includes(Buffer.from([0x1d, 0x56, 0x00, 0x0a])) || buf.lastIndexOf(Buffer.from([0x1d, 0x56, 0x00])) === buf.length - 3,
    'injected cut command present');
  const text = buf.toString('latin1');
  assert.ok(text.includes('S/N SN?p??@'.slice(0, 8)), 'serial sanitised, not dropped');
});

test('csvCell: whitespace-prefixed formulas defused, numbers untouched', () => {
  assert.equal(csvCell('  =HYPERLINK("http://x")'), `"'  =HYPERLINK(""http://x"")"`);
  assert.equal(csvCell('\t+1+1'), `'\t+1+1`);
  assert.equal(csvCell(' @SUM(A1)'), `' @SUM(A1)`);
  assert.equal(csvCell(' -2+3'), `' -2+3`);
  assert.equal(csvCell('+91 98765-43210'), '+91 98765-43210');
  assert.equal(csvCell('-12.50'), '-12.50');
  assert.equal(csvCell(-5), '-5');
});
