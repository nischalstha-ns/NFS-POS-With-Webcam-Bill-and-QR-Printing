// UPI removal: new sales/refunds reject UPI everywhere (400), the UPI
// endpoint is 410, settings upiId writes never persist, and historical
// UPI records (seeded directly via Prisma, as pre-removal data would
// exist) stay readable in invoices, analytics and shift totals.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const { TENDER_METHODS, paymentMethodLabel } = require('../src/lib/nepalPayments');

const PW = 'correct-horse-battery';
let srv;
let admin;
let product;
let apiKey;
let prisma;

test.before(async () => {
  srv = await startServer(4199);
  admin = client(srv.base);
  assert.equal((await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW })).status, 201);
  assert.equal((await admin.post('/api/auth/login', { email: 'o@example.com', password: PW })).status, 200);
  const s = await admin.post('/api/settings', { shopName: 'No UPI Shop', address1: 'Tokha', upiId: 'shop@okbank' });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  assert.equal(s.data.upiId, null, 'upiId is stripped on settings create');
  const p = await admin.post('/api/products', { barcode: 'NU-1', sku: 'NU-1', name: 'Widget', purchasePrice: 10, sellingPrice: 100, taxRate: 0, stock: 50 });
  assert.equal(p.status, 201, JSON.stringify(p.data));
  product = p.data;
  const k = await admin.post('/api/api-keys', { name: 'ext', scopes: ['bills:write', 'bills:read', 'orders:write'], confirmPassword: PW });
  assert.equal(k.status, 201, JSON.stringify(k.data));
  apiKey = k.data.apiKey;
  // Direct Prisma handle on the test DB for seeding legacy rows.
  const { PrismaClient } = require('@prisma/client');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${srv.dbPath}` }) });
});
test.after(async () => {
  await prisma?.$disconnect();
  srv?.stop();
});

test('tender contract: no UPI for new sales, legacy label kept', () => {
  assert.deepEqual(TENDER_METHODS, ['CASH', 'CARD', 'ESEWA', 'FONEPAY', 'QR']);
  assert.equal(paymentMethodLabel('UPI'), 'UPI', 'historical UPI records still label readably');
});

test('POS checkout rejects UPI: single method and split allocation', async () => {
  const before = (await admin.get('/api/invoices')).data.length;
  const single = await admin.post('/api/invoices', { items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'UPI' });
  assert.equal(single.status, 400, JSON.stringify(single.data));
  const split = await admin.post('/api/invoices', {
    items: [{ productId: product.id, quantity: 1 }],
    payments: [{ method: 'UPI', amount: 60 }, { method: 'CASH', amount: 40 }],
  });
  assert.equal(split.status, 400, JSON.stringify(split.data));
  assert.equal((await admin.get('/api/invoices')).data.length, before, 'no invoice created');
});

test('external bills + MCP create_bill reject UPI; default method is CASH', async () => {
  const api = client(srv.base);
  const hdr = { authorization: `Bearer ${apiKey}` };
  const bad = await api.post('/api/external/bills', { externalRef: 'upi-1', items: [{ sku: 'NU-1', quantity: 1 }], paymentMethod: 'UPI' }, hdr);
  assert.equal(bad.status, 400, JSON.stringify(bad.data));

  // Default (no paymentMethod) is CASH, never UPI.
  const dflt = await api.post('/api/external/bills', { externalRef: 'cash-1', items: [{ sku: 'NU-1', quantity: 1 }], amountPaid: 100 }, hdr);
  assert.equal(dflt.status, 201, JSON.stringify(dflt.data));
  assert.equal(dflt.data.invoice.paymentMethod, 'CASH');

  const rpc = async (id, method, params) => {
    const r = await fetch(`${srv.base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const t = await r.text();
    const line = t.split('\n').find((l) => l.startsWith('data:'));
    return JSON.parse(line ? line.slice(5) : t);
  };
  await rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  const mcpBad = await rpc(2, 'tools/call', {
    name: 'create_bill',
    arguments: { externalRef: 'mcp-upi-1', items: [{ sku: 'NU-1', quantity: 1 }], paymentMethod: 'UPI' },
  });
  assert.equal(mcpBad.result.isError, true, JSON.stringify(mcpBad));
  const mcpDefault = await rpc(3, 'tools/call', {
    name: 'create_bill',
    arguments: { externalRef: 'mcp-cash-1', items: [{ sku: 'NU-1', quantity: 1 }], amountPaid: 100 },
  });
  assert.notEqual(mcpDefault.result.isError, true, JSON.stringify(mcpDefault));
  assert.equal(JSON.parse(mcpDefault.result.content[0].text).invoice.paymentMethod, 'CASH');
});

test('orders: create with UPI and collect with UPI are rejected', async () => {
  const api = client(srv.base);
  const hdr = { authorization: `Bearer ${apiKey}` };
  const badCreate = await api.post('/api/external/orders', { externalId: 'ord-upi', items: [{ sku: 'NU-1', quantity: 1 }], paymentMethod: 'UPI' }, hdr);
  assert.equal(badCreate.status, 400, JSON.stringify(badCreate.data));

  const placed = await api.post('/api/external/orders', { externalId: 'ord-1', items: [{ sku: 'NU-1', quantity: 1 }], customer: { name: 'Pay', phone: '9800000009' }, paid: false }, hdr);
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const id = placed.data.order.id;
  const badCollect = await admin.post(`/api/orders/${id}/collect`, { paymentMethod: 'UPI' });
  assert.equal(badCollect.status, 400, JSON.stringify(badCollect.data));
  // The order is untouched and still collectable with a real method.
  const ok = await admin.post(`/api/orders/${id}/collect`, { paymentMethod: 'CARD' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.invoice.paymentMethod, 'CARD');
});

test('returns reject UPI refundMethod', async () => {
  const sale = await admin.post('/api/invoices', { items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'CARD' });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  const lineId = sale.data.items[0].id;
  const bad = await admin.post('/api/returns', {
    invoiceId: sale.data.id,
    items: [{ invoiceItemId: lineId, quantity: 1 }],
    refundMethod: 'UPI',
    confirmPassword: PW,
  });
  assert.equal(bad.status, 400, JSON.stringify(bad.data));
  const ok = await admin.post('/api/returns', {
    invoiceId: sale.data.id,
    items: [{ invoiceItemId: lineId, quantity: 1 }],
    refundMethod: 'CARD',
    confirmPassword: PW,
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.refundMethod, 'CARD');
});

test('settings PUT upiId does not persist or change the stored value; /payments/upi is 410', async () => {
  const put = await admin.put('/api/settings', { upiId: 'evil@okbank', confirmPassword: PW });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal((await admin.get('/api/settings')).data.upiId, null, 'PUT upiId not persisted');

  // A legacy value already in the column is left exactly as it was.
  await prisma.shopSettings.updateMany({ data: { upiId: 'legacy@okbank' } });
  const put2 = await admin.put('/api/settings', { upiId: 'new@okbank', confirmPassword: PW });
  assert.equal(put2.status, 200, JSON.stringify(put2.data));
  assert.equal((await admin.get('/api/settings')).data.upiId, 'legacy@okbank', 'stored legacy upiId unchanged by PUT');

  const gone = await admin.get('/api/payments/upi?amount=100&ref=INV1');
  assert.equal(gone.status, 410, JSON.stringify(gone.data));
  assert.match(gone.data.error, /UPI.*no longer supported/);
});

test('legacy UPI invoice/refund seeded via Prisma stays readable; analytics + shift report it', async () => {
  const open = await admin.post('/api/shifts/open', { openingFloat: 0 });
  assert.equal(open.status, 201, JSON.stringify(open.data));

  const legacy = await prisma.invoice.create({
    data: {
      invoiceNumber: 'LEGACY-UPI-1',
      customerName: 'Old Customer',
      subtotal: 123,
      taxAmount: 0,
      totalAmount: 123,
      paymentMethod: 'UPI',
      amountPaid: 123,
      shiftId: open.data.id,
      items: { create: [{ productId: product.id, name: product.name, quantity: 1, price: 123, total: 123 }] },
      payments: { create: [{ method: 'UPI', amount: 123 }] },
      returns: { create: [{ totalRefund: 10, refundMethod: 'UPI' }] },
    },
    include: { items: true, payments: true, returns: true },
  });
  assert.equal(legacy.paymentMethod, 'UPI');

  const got = await admin.get(`/api/invoices/${legacy.id}`);
  assert.equal(got.status, 200, JSON.stringify(got.data));
  assert.equal(got.data.paymentMethod, 'UPI');

  const analytics = await admin.get('/api/invoices/analytics');
  assert.equal(analytics.status, 200, JSON.stringify(analytics.data));
  const upiMix = analytics.data.paymentMethods.find((m) => m.method === 'UPI');
  assert.ok(upiMix, 'analytics still reports historical UPI');
  assert.equal(upiMix.count, 1);
  assert.equal(upiMix.revenue, 123);

  const shift = await admin.get('/api/shifts/current');
  assert.equal(shift.status, 200, JSON.stringify(shift.data));
  assert.equal(shift.data.salesByMethod.UPI, 123, 'shift byMethod reports legacy UPI without crashing');
  assert.equal(shift.data.cashSales, 0, 'legacy UPI is not drawer cash');

  // Receipt/PDF for the legacy bill still renders (label mapping kept).
  const pdf = await admin.get(`/api/print/${legacy.id}/pdf?layout=a4`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
});
