// Codes Center backend tests (audit 25 contracts, report 26).
// Unit: GS1 check digits incl. UPC-E expansion classes, module encoders,
// QR payload, layout geometry. API: admin-only, assign/validate, regenerate
// history, idempotent jobs, vector PDF, templates, queue transitions,
// bridge absent (honest) and bridge present (fake bridge server).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client } = require('./helpers');
const engine = require('../src/lib/codes/engine');
const { computeLayout, normalizeLayout } = require('../src/lib/codes/layout');
const { renderLabelPdfBuffer, pdfFilename } = require('../src/lib/codes/pdf');

const PW = 'correct-horse-battery';

// ---------- unit: validation / check digits ----------
test('GTIN validation: GS1 vectors pass, wrong check digits and NFS ids are rejected', () => {
  for (const [type, value] of [
    ['EAN13', '5901234123457'], ['EAN13', '4006381333931'],
    ['EAN8', '96385074'], ['UPCA', '036000291452'], ['UPCE', '01234565'],
  ]) {
    const r = engine.validateCode(type, value);
    assert.equal(r.valid, true, `${type} ${value}: ${r.errors}`);
    assert.equal(r.normalizedValue, value);
  }
  // Body without check digit is completed; wrong check digit is rejected.
  assert.equal(engine.validateCode('EAN13', '590123412345').normalizedValue, '5901234123457');
  assert.equal(engine.validateCode('EAN8', '9638507').normalizedValue, '96385074');
  assert.equal(engine.validateCode('UPCA', '03600029145').normalizedValue, '036000291452');
  for (const [type, value] of [['EAN13', '5901234123450'], ['EAN8', '96385070'], ['UPCA', '036000291450'], ['UPCE', '01234564']]) {
    assert.equal(engine.validateCode(type, value).valid, false, `${type} ${value} must fail`);
  }
  // Never derive a GTIN from an NFS id / internal code.
  for (const type of engine.GTIN_TYPES) {
    const r = engine.validateCode(type, 'NFS-001');
    assert.equal(r.valid, false, `${type} must reject NFS-001`);
    assert.match(r.errors.join(' '), /GTIN/);
  }
  assert.equal(engine.validateCode('EAN13', '12345').valid, false);
  assert.equal(engine.validateCode('UPCE', '21234565').valid, false, 'UPC-E number system must be 0 or 1');
});

test('UPC-E expansion covers every last-digit class', () => {
  const vectors = [
    ['01234505', '012000003455'], // last 0
    ['01234514', '012100003454'], // last 1
    ['01234523', '012200003453'], // last 2
    ['01234531', '012300000451'], // last 3
    ['01234543', '012340000053'], // last 4
    ['01234558', '012345000058'], // last 5
    ['01234565', '012345000065'], // last 6
    ['11234562', '112345000062'], // number system 1
    ['04252614', '042100005264'],
  ];
  for (const [upce, upca] of vectors) {
    assert.equal(engine.expandUpcE(upce), upca, upce);
    assert.equal(engine.validateCode('UPCE', upce).valid, true, upce);
    assert.equal(engine.validateCode('UPCA', upca).valid, true, upca);
  }
});

test('CODE128/CODE39 validation, charsets and check characters', () => {
  assert.equal(engine.validateCode('CODE128', 'NFS-001').valid, true);
  assert.equal(engine.validateCode('CODE128', 'café').valid, false);
  assert.equal(engine.validateCode('CODE128', '').valid, false);
  assert.equal(engine.validateCode('CODE39', 'ABC-123 $/+%').valid, true);
  assert.equal(engine.validateCode('CODE39', 'abc').normalizedValue, 'ABC');
  assert.equal(engine.validateCode('CODE39', 'ABC*123').valid, false, '* is start/stop only');
  assert.equal(engine.code39CheckChar('CODE39'), 'W'); // classic mod-43 example
  assert.equal(engine.validateCode('CODE39', 'CODE39W', { checkDigit: true, expectCheckDigit: true }).valid, true);
  assert.equal(engine.validateCode('CODE39', 'CODE39X', { checkDigit: true, expectCheckDigit: true }).valid, false);
  assert.equal(engine.validateCode('NFS', 'NFS-001').valid, true);
  assert.equal(engine.validateCode('NFS', 'NFS-1').valid, false);
  assert.equal(engine.validateCode('BOGUS', 'x').valid, false);
});

// ---------- unit: encoders ----------
test('module encoders: lengths, guards and checksums', () => {
  const ean13 = engine.encodeBarcode('EAN13', '5901234123457');
  assert.equal(ean13.bits.length, 95);
  assert.equal(ean13.bits.slice(0, 3), '101');
  assert.equal(ean13.bits.slice(45, 50), '01010');
  assert.equal(engine.encodeBarcode('EAN8', '96385074').bits.length, 67);
  assert.equal(engine.encodeBarcode('UPCA', '036000291452').bits.length, 95);
  const upce = engine.encodeBarcode('UPCE', '01234565');
  assert.equal(upce.bits.length, 51);
  assert.equal(upce.bits.slice(0, 3), '101');
  assert.equal(upce.bits.slice(-6), '010101');

  const values = engine.code128Values('NFS-001');
  assert.equal(values[0], 104, 'start B');
  assert.equal(values[values.length - 1], 106, 'stop');
  let sum = 104;
  'NFS-001'.split('').forEach((ch, i) => { sum += (ch.charCodeAt(0) - 32) * (i + 1); });
  assert.equal(values[values.length - 2], sum % 103, 'mod-103 checksum');
  assert.equal(engine.encodeCode128('NFS-001').length, (values.length - 1) * 11 + 13);
  assert.equal(engine.CODE128_WIDTHS.length, 107);
  engine.CODE128_WIDTHS.forEach((w, i) => {
    assert.equal([...w].reduce((a, c) => a + Number(c), 0), i === 106 ? 13 : 11, `widths[${i}]`);
  });

  const c39 = engine.encodeCode39('ABC');
  // start + 3 chars + stop, 12 modules each + 1-module gaps
  assert.equal(c39.length, 5 * 12 + 4);
  assert.throws(() => engine.encodeBarcode('EAN13', 'NFS-001'), /GTIN/);
});

test('QR payload builder honours settings toggles, compact default is bare NFS', () => {
  const product = { id: 7, nfsCode: 'NFS-007', sku: 'SHOE-42', name: 'Runner', sellingPrice: 2500 };
  assert.equal(engine.buildQrPayload(product, {}), 'NFS-007');
  assert.equal(
    engine.buildQrPayload(product, { includeSku: true, includePrice: true }),
    JSON.stringify({ n: 'NFS-007', s: 'SHOE-42', p: '2500.00' }),
  );
  assert.equal(
    engine.buildQrPayload(product, { includeSku: true, compact: false }),
    'NFS: NFS-007\nSKU: SHOE-42',
  );
  assert.equal(
    engine.buildQrPayload(product, { includeNfs: false, includeUrl: true, baseUrl: 'https://shop.example/p' }),
    'https://shop.example/p?nfs=NFS-007',
  );
  assert.equal(
    engine.buildQrPayload(product, { includeNfs: false, includeUrl: true, urlTemplate: 'https://shop.example/{sku}' }),
    'https://shop.example/SHOE-42',
  );
});

// ---------- unit: layout + PDF ----------
test('layout calc: grid, page counts, roll, landscape, impossible geometry', () => {
  const geo = computeLayout({ paper: 'A4', labelWidthMm: 50, labelHeightMm: 30, marginTopMm: 10, marginBottomMm: 10, marginLeftMm: 10, marginRightMm: 10, gapXMm: 2, gapYMm: 2 }, 25);
  assert.equal(geo.columns, 3);
  assert.equal(geo.rows, 8);
  assert.equal(geo.perPage, 24);
  assert.equal(geo.pages, 2);
  assert.deepEqual(geo.position(0), { page: 0, xMm: 10, yMm: 10 });
  assert.equal(geo.position(24).page, 1);

  const roll = computeLayout({ paper: 'roll', labelWidthMm: 50, labelHeightMm: 30, marginTopMm: 2, marginBottomMm: 2, marginLeftMm: 2, marginRightMm: 2, gapXMm: 0, gapYMm: 0 }, 3);
  assert.equal(roll.perPage, 1);
  assert.equal(roll.pages, 3);
  assert.equal(roll.pageWidthMm, 54);

  const land = computeLayout({ paper: 'A4', orientation: 'landscape', labelWidthMm: 50, labelHeightMm: 30 }, 1);
  assert.ok(land.pageWidthMm > land.pageHeightMm);
  assert.throws(() => computeLayout({ paper: 'A5', labelWidthMm: 500, labelHeightMm: 30 }, 1), /does not fit/);
  assert.throws(() => normalizeLayout({ paper: 'Tabloid' }), /Unknown paper/);
  assert.throws(() => normalizeLayout({ paper: 'custom' }), /paperWidthMm/);
  const explicit = computeLayout({ paper: 'A4', labelWidthMm: 50, labelHeightMm: 30, columns: 2, rows: 2 }, 5);
  assert.equal(explicit.perPage, 4);
  assert.equal(explicit.pages, 2);
});

test('label PDF: magic bytes, A4 MediaBox, multi-page, filename format', async () => {
  const item = { productName: 'Runner Shoes', nfsCode: 'NFS-001', sku: 'SHOE-42', barcodeType: 'EAN13', barcodeValue: '5901234123457', qrPayload: 'NFS-001', price: 2500, copies: 25, barcode: true, qr: true, status: 'QUEUED' };
  const { buffer, geo, labelCount } = await renderLabelPdfBuffer({
    items: [item], layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30 }, mode: 'both', symbol: 'Rs.',
  });
  assert.equal(buffer.slice(0, 5).toString(), '%PDF-');
  assert.equal(labelCount, 25);
  assert.equal(geo.pages, 2);
  const text = buffer.toString('latin1');
  const boxes = text.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g) || [];
  assert.equal(boxes.length, 2, 'two pages');
  const [, w, h] = boxes[0].match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.ok(Math.abs(Number(w) - 595.276) < 1, `A4 width pt: ${w}`);
  assert.ok(Math.abs(Number(h) - 841.89) < 1, `A4 height pt: ${h}`);
  assert.match(pdfFilename(new Date(2026, 11, 26, 9, 5)), /^NFS_Codes_2026-12-26_09-05\.pdf$/);
});

// ---------- API integration ----------
async function adminAndCashier(srv) {
  const admin = client(srv.base);
  await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
  await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
  await admin.post('/api/auth/users', { name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier', permissions: [], confirmPassword: PW });
  const cashier = client(srv.base);
  await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });
  return { admin, cashier };
}

test('Codes Center API: lifecycle, jobs, PDF, templates, queue, bridge', async () => {
  const srv = await startServer(4193);
  let bridgeServer = null;
  try {
    const { admin, cashier } = await adminAndCashier(srv);
    const p1 = await admin.post('/api/products', { barcode: '5901234123457', name: 'Runner Shoes', sku: 'SHOE-42', purchasePrice: 1000, sellingPrice: 2500, stock: 5 });
    assert.equal(p1.status, 201, JSON.stringify(p1.data));
    const p2 = await admin.post('/api/products', { barcode: '4006381333931', name: 'Sandals, "Special"', purchasePrice: 500, sellingPrice: 900, stock: 3 });
    assert.equal(p2.status, 201, JSON.stringify(p2.data));

    // Admin-only everywhere.
    for (const url of ['/api/codes/overview', '/api/codes/list', '/api/codes/history', '/api/codes/templates', '/api/codes/jobs', '/api/codes/printers', '/api/codes/bridge/status', '/api/codes/settings']) {
      assert.equal((await cashier.get(url)).status, 403, url);
    }

    // Overview + list with lazy mirror backfill.
    const overview = await admin.get('/api/codes/overview');
    assert.equal(overview.status, 200, JSON.stringify(overview.data));
    assert.equal(overview.data.products.total, 2);
    assert.equal(overview.data.products.missing, 0);
    assert.equal(overview.data.codes.byType.NFS, 2);
    const list = await admin.get('/api/codes/list?search=Runner');
    assert.equal(list.data.total, 1);
    assert.equal(list.data.entries[0].value, p1.data.nfsCode);
    assert.equal(list.data.entries[0].lastPrintedAt, null);

    // Validate endpoint + GTIN assign rules.
    const bad = await admin.post('/api/codes/validate', { type: 'EAN13', value: p1.data.nfsCode });
    assert.equal(bad.data.valid, false);
    const assignBad = await admin.post(`/api/codes/products/${p1.data.id}/codes`, { type: 'EAN13', value: '5901234123450' });
    assert.equal(assignBad.status, 400);
    const assignNoValue = await admin.post(`/api/codes/products/${p1.data.id}/codes`, { type: 'UPCA' });
    assert.equal(assignNoValue.status, 400, 'GTIN cannot be generated from NFS');
    const assign = await admin.post(`/api/codes/products/${p1.data.id}/codes`, { type: 'EAN13', value: '590123412345', isPrimary: true });
    assert.equal(assign.status, 201, JSON.stringify(assign.data));
    assert.equal(assign.data.entry.value, '5901234123457');
    const dupOther = await admin.post(`/api/codes/products/${p2.data.id}/codes`, { type: 'EAN13', value: '5901234123457' });
    assert.equal(dupOther.status, 409);
    const qrAssign = await admin.post(`/api/codes/products/${p1.data.id}/codes`, { type: 'QR' });
    assert.equal(qrAssign.status, 201);
    assert.equal(qrAssign.data.entry.value, p1.data.nfsCode, 'compact QR default is bare NFS');
    const c39Assign = await admin.post(`/api/codes/products/${p2.data.id}/codes`, { type: 'CODE39', value: 'CODE39', checkDigit: true });
    assert.equal(c39Assign.status, 201, JSON.stringify(c39Assign.data));
    assert.equal(c39Assign.data.entry.value, 'CODE39W', 'mod-43 check character stored for printing');

    // Deactivate / restore.
    const entryId = assign.data.entry.id;
    assert.equal((await admin.post(`/api/codes/entries/${entryId}/deactivate`, {})).data.entry.status, 'DEACTIVATED');
    assert.equal((await admin.post(`/api/codes/entries/${entryId}/restore`, {})).data.entry.status, 'ACTIVE');

    // Regenerate needs confirm, archives old, preserves history.
    assert.equal((await admin.post(`/api/codes/products/${p1.data.id}/regenerate`, {})).status, 400);
    const regen = await admin.post(`/api/codes/products/${p1.data.id}/regenerate`, { confirm: true });
    assert.equal(regen.status, 200, JSON.stringify(regen.data));
    assert.equal(regen.data.oldCode, p1.data.nfsCode);
    assert.notEqual(regen.data.newCode, p1.data.nfsCode);
    const archived = await admin.get('/api/codes/list?status=ARCHIVED&type=NFS');
    assert.ok(archived.data.entries.some((e) => e.value === p1.data.nfsCode), 'old NFS archived');
    const histAfterRegen = await admin.get(`/api/codes/history?action=CODE_REGENERATED&productId=${p1.data.id}`);
    assert.equal(histAfterRegen.data.total, 1);
    assert.equal(histAfterRegen.data.history[0].details.oldCode, p1.data.nfsCode);
    const products = await admin.get('/api/products');
    assert.equal(products.data.find((p) => p.id === p1.data.id).nfsCode, regen.data.newCode);

    // Templates: 6 seeds, CRUD, duplicate, delete does not resurrect seeds.
    const templates = await admin.get('/api/codes/templates');
    assert.equal(templates.data.templates.length, 6, JSON.stringify(templates.data.templates.map((t) => t.name)));
    for (const name of ['NFS Standard A4', 'Small Product Label', 'Barcode Label', 'QR Label', 'Combined Label', 'Custom Thermal Label']) {
      assert.ok(templates.data.templates.some((t) => t.name === name), name);
    }
    const created = await admin.post('/api/codes/templates', { name: 'My Template', mode: 'qr', layout: { paper: 'A5', labelWidthMm: 40, labelHeightMm: 40 } });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const dup = await admin.post(`/api/codes/templates/${created.data.template.id}/duplicate`, {});
    assert.equal(dup.status, 201);
    assert.match(dup.data.template.name, /My Template copy/);
    const updated = await admin.put(`/api/codes/templates/${created.data.template.id}`, { mode: 'both' });
    assert.equal(updated.data.template.mode, 'both');
    assert.equal((await admin.del(`/api/codes/templates/${dup.data.template.id}`)).status, 200);
    assert.equal((await admin.get('/api/codes/templates')).data.templates.length, 7);

    // Settings: QR config + write-only bridge token.
    const settings = await admin.put('/api/codes/settings', {
      qr: { includeNfs: true, includeSku: true, includePrice: false, includeName: false, includeUrl: false, compact: true },
      bridgeToken: 'test-bridge-token',
    });
    assert.equal(settings.status, 200, JSON.stringify(settings.data));
    assert.equal(settings.data.tokenSet, true);
    assert.ok(!JSON.stringify(settings.data).includes('test-bridge-token'), 'token never returned');
    assert.equal(settings.data.qr.includeSku, true);

    // Bridge absent: honest connected:false, saved printers only.
    const bridgeAbsent = await admin.get('/api/codes/bridge/status');
    assert.equal(bridgeAbsent.data.connected, false);
    const printersAbsent = await admin.get('/api/codes/printers');
    assert.equal(printersAbsent.data.connected, false);
    assert.deepEqual(printersAbsent.data.printers, []);
    assert.equal((await admin.post('/api/codes/printers/test', { printerKey: 'label-1' })).status, 503);

    // Job: idempotent create, partial failure, PDF, history, lastPrintedAt.
    const jobBody = {
      idempotencyKey: 'test-job-1', mode: 'both', output: 'pdf',
      layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30 },
      items: [
        { productId: p1.data.id, copies: 3 },
        { productId: p2.data.id, copies: 2 },
        { productId: 99999, copies: 1 },
      ],
    };
    const job1 = await admin.post('/api/codes/jobs', jobBody);
    assert.equal(job1.status, 201, JSON.stringify(job1.data));
    assert.equal(job1.data.job.status, 'READY');
    assert.equal(job1.data.job.totalLabels, 6);
    assert.equal(job1.data.job.failedLabels, 1, 'unknown product is a per-item failure');
    assert.equal(job1.data.job.items.find((i) => i.productId === null).status, 'FAILED');
    const jobDup = await admin.post('/api/codes/jobs', jobBody);
    assert.equal(jobDup.status, 200);
    assert.equal(jobDup.data.job.id, job1.data.job.id, 'duplicate idempotencyKey returns existing job');
    assert.equal(jobDup.data.created, false);
    const jobCreatedHist = await admin.get('/api/codes/history?action=JOB_CREATED');
    assert.equal(jobCreatedHist.data.total, 1, 'no double history for duplicate job');

    const pdf = await admin.get(`/api/codes/jobs/${job1.data.job.id}/pdf`);
    assert.equal(pdf.status, 200);
    assert.ok(Buffer.isBuffer(pdf.data) && pdf.data.slice(0, 5).toString() === '%PDF-');
    assert.match(pdf.headers.get('content-disposition') || '', /NFS_Codes_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.pdf/);
    const jobAfterPdf = await admin.get(`/api/codes/jobs/${job1.data.job.id}`);
    assert.equal(jobAfterPdf.data.job.status, 'READY', 'PDF generation is not printing');
    assert.equal(jobAfterPdf.data.job.completedLabels, 5);
    const pdfHist = await admin.get('/api/codes/history?action=PDF_GENERATED');
    assert.ok(pdfHist.data.total >= 1);
    const listPrinted = await admin.get(`/api/codes/list?search=${regen.data.newCode}`);
    assert.ok(listPrinted.data.entries[0].lastPrintedAt, 'lastPrintedAt recorded');

    // Label cap.
    const tooBig = await admin.post('/api/codes/jobs', {
      mode: 'barcode', output: 'pdf', layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30 },
      items: Array.from({ length: 6 }, () => ({ productId: p1.data.id, copies: 1000 })),
    });
    assert.equal(tooBig.status, 400);
    assert.match(tooBig.data.error, /cap is 5000/);

    // Queue transitions: pause/resume, cancel, retry, reprint.
    const job2 = await admin.post('/api/codes/jobs', {
      idempotencyKey: 'test-job-2', mode: 'barcode', output: 'pdf',
      layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30 },
      items: [{ productId: p2.data.id, copies: 1 }],
    });
    const j2 = job2.data.job.id;
    assert.equal((await admin.post(`/api/codes/jobs/${j2}/pause`, {})).data.job.status, 'PAUSED');
    assert.equal((await admin.get(`/api/codes/jobs/${j2}/pdf`)).status, 409, 'paused job does not render');
    assert.equal((await admin.post(`/api/codes/jobs/${j2}/resume`, {})).data.job.status, 'READY');
    assert.equal((await admin.post(`/api/codes/jobs/${j2}/cancel`, {})).data.job.status, 'CANCELLED');
    assert.equal((await admin.post(`/api/codes/jobs/${j2}/cancel`, {})).status, 409);
    assert.equal((await admin.post(`/api/codes/jobs/${j2}/retry`, {})).data.job.status, 'READY');
    const reprint = await admin.post(`/api/codes/jobs/${j2}/reprint`, { idempotencyKey: 'test-reprint-1' });
    assert.equal(reprint.status, 201);
    assert.notEqual(reprint.data.job.id, j2);
    const reprintDup = await admin.post(`/api/codes/jobs/${j2}/reprint`, { idempotencyKey: 'test-reprint-1' });
    assert.equal(reprintDup.data.job.id, reprint.data.job.id);

    // Calibration PDF.
    const cal = await admin.post('/api/codes/calibration.pdf', { layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30 } });
    assert.equal(cal.status, 200);
    assert.ok(Buffer.isBuffer(cal.data) && cal.data.slice(0, 5).toString() === '%PDF-');

    // History CSV export with proper escaping (product name has comma+quotes).
    const csv = await admin.get('/api/codes/history/export.csv');
    assert.equal(csv.status, 200);
    const csvText = Buffer.isBuffer(csv.data) ? csv.data.toString() : String(csv.data);
    assert.match(csvText, /^id,createdAt,action,/);
    assert.ok(csvText.includes('CODE_REGENERATED'));
    assert.ok(csvText.includes('"Sandals, ""Special"""') || !csvText.includes('Sandals'), 'CSV quoting');

    // Bridge present: fake bridge server, token header, discovery merge,
    // test/sample forwarding, bridge job submits honestly.
    const seen = [];
    bridgeServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        seen.push({ url: req.url, token: req.headers['x-bridge-token'], body: body ? JSON.parse(body) : null });
        res.setHeader('content-type', 'application/json');
        if (req.url === '/health') res.end(JSON.stringify({ ok: true, version: 'fake-1' }));
        else if (req.url === '/printers') res.end(JSON.stringify({ printers: [{ key: 'label-1', name: 'Label Printer', capabilities: { dpi: 203 } }] }));
        else if (req.url === '/print') res.end(JSON.stringify({ ok: true, jobId: 'bridge-42', status: 'SUBMITTED' }));
        else res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise((r) => bridgeServer.listen(0, '127.0.0.1', r));
    const bridgeUrl = `http://127.0.0.1:${bridgeServer.address().port}`;
    // Env bridge token is stored, so first setting the URL needs password
    // confirm (stored secret must not go to a new host on session alone).
    assert.equal((await admin.put('/api/codes/settings', { bridgeUrl })).status, 401);
    await admin.put('/api/codes/settings', { bridgeUrl, confirmPassword: PW });
    const status = await admin.get('/api/codes/bridge/status');
    assert.equal(status.data.connected, true, JSON.stringify(status.data));
    const printers = await admin.get('/api/codes/printers');
    assert.equal(printers.data.connected, true);
    assert.equal(printers.data.printers.length, 1);
    assert.equal(printers.data.printers[0].key, 'label-1');
    assert.equal(printers.data.printers[0].discovered, true);
    const putPrinter = await admin.put('/api/codes/printers/label-1', { role: 'label', language: 'zpl' });
    assert.equal(putPrinter.data.printer.language, 'zpl');
    const merged = await admin.get('/api/codes/printers');
    assert.equal(merged.data.printers[0].role, 'label', 'saved role merges with discovery');
    assert.equal((await admin.post('/api/codes/printers/test', { printerKey: 'label-1' })).status, 200);
    const sample = await admin.post('/api/codes/printers/sample', { printerKey: 'label-1', kind: 'label' });
    assert.equal(sample.status, 200, JSON.stringify(sample.data));
    assert.equal(sample.data.format, 'zpl');
    const sampleCall = seen.find((s) => s.url === '/print' && s.body.kind === 'raw');
    assert.ok(Buffer.from(sampleCall.body.dataBase64, 'base64').toString().includes('^XA'), 'ZPL sample payload');
    assert.ok(seen.every((s) => s.token === 'test-bridge-token'), 'bridge token header sent');

    const bridgeJob = await admin.post('/api/codes/jobs', {
      idempotencyKey: 'test-bridge-job', mode: 'both', output: 'bridge', printerKey: 'label-1',
      layout: { paper: 'roll', labelWidthMm: 50, labelHeightMm: 30, marginTopMm: 2, marginBottomMm: 2, marginLeftMm: 2, marginRightMm: 2, gapXMm: 0, gapYMm: 0, border: false },
      items: [{ productId: p1.data.id, copies: 2 }],
    });
    assert.equal(bridgeJob.status, 201, JSON.stringify(bridgeJob.data));
    assert.equal(bridgeJob.data.job.status, 'SUBMITTED', 'submitted, never fake-completed');
    const printCall = seen.find((s) => s.url === '/print' && s.body.kind === 'pdf');
    assert.equal(printCall.body.kind, 'pdf');
    assert.equal(Buffer.from(printCall.body.dataBase64, 'base64').slice(0, 5).toString(), '%PDF-');
    const submittedHist = await admin.get('/api/codes/history?action=PRINT_SUBMITTED');
    assert.ok(submittedHist.data.total >= 1);

    // Bridge goes away: job fails honestly, retry after recovery path exists.
    await new Promise((r) => bridgeServer.close(r));
    bridgeServer = null;
    const failedJob = await admin.post('/api/codes/jobs', {
      idempotencyKey: 'test-bridge-down', mode: 'barcode', output: 'bridge', printerKey: 'label-1',
      layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30 },
      items: [{ productId: p1.data.id, copies: 1 }],
    });
    assert.equal(failedJob.data.job.status, 'FAILED');
    assert.match(failedJob.data.job.error, /unreachable|timed out/);
    const printersDown = await admin.get('/api/codes/printers');
    assert.equal(printersDown.data.connected, false);
    assert.equal(printersDown.data.printers.length, 1, 'saved printer still known');
    assert.equal(printersDown.data.printers[0].discovered, false);

    // Restart recovery: a job stuck RENDERING (crash mid-render) returns to
    // QUEUED via recoverJobs(), the same call the first jobs request makes.
    const Database = require('better-sqlite3');
    const db = new Database(srv.dbPath);
    db.prepare("UPDATE PrintJob SET status = 'RENDERING' WHERE id = ?").run(j2);
    db.close();
    const { execFileSync } = require('node:child_process');
    const path = require('node:path');
    const out = execFileSync(process.execPath, ['-e', `
      const { recoverJobs } = require('./src/lib/codes/service');
      const prisma = require('./src/lib/prisma');
      (async () => {
        const recovered = await recoverJobs();
        const job = await prisma.printJob.findUnique({ where: { id: ${'${j2}'} } });
        console.log(JSON.stringify({ recovered, status: job.status, error: job.error }));
        await prisma.$disconnect();
      })().catch((e) => { console.error(e); process.exit(1); });
    `.replace('${j2}', String(j2))], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, DATABASE_URL: `file:${srv.dbPath}` },
      encoding: 'utf8',
    });
    const recovery = JSON.parse(out.trim().split('\n').pop());
    assert.equal(recovery.recovered, 1);
    assert.equal(recovery.status, 'QUEUED');
    assert.match(recovery.error, /Recovered after restart/);
  } finally {
    if (bridgeServer) await new Promise((r) => bridgeServer.close(r));
    srv.stop();
  }
});
