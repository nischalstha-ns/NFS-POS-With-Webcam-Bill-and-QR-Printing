// Nepal PAN / VAT billing: BS calendar, amount in words, sequential
// fiscal-year bill numbers, buyer rule, cancel/copy, print formats, and
// the bigger Codes QR. Format follows IRD-prescribed fields; this is NOT
// IRD approval and CBMS is not connected (see AUDIT_REPORTS/50).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, client } = require('./helpers');
const {
  adToBs, bsToAd, fiscalYearOf, isValidNepalPan, formatBillNumber,
  amountInWordsEn, amountInWordsNe, amountInWordsNeRoman, allocateBillNumber,
} = require('../src/lib/nepalBilling');
const { buildReceiptHtml } = require('../src/lib/receipt');
const { buildReceiptPdf } = require('../src/lib/pdf');
const { buildInvoicePdf } = require('../src/lib/pdfInvoice');
const { buildReceiptEscPos } = require('../src/lib/escposReceipt');
const { normalizeLayout, resolveQrSizeMm, qrModuleMm, QR_PRESETS } = require('../src/lib/codes/layout');
const { renderLabelPdfBuffer } = require('../src/lib/codes/pdf');

const PW = 'correct-horse-battery';
const bs = (y, m, d) => ({ year: y, month: m, day: d });

test('BS conversion anchors + fiscal year (Shrawan boundary)', () => {
  assert.deepEqual(adToBs(new Date(2026, 11, 29)), bs(2083, 9, 14)); // today anchor
  assert.deepEqual(adToBs(new Date(2024, 3, 13)), bs(2081, 1, 1));
  assert.deepEqual(adToBs(new Date(2025, 3, 14)), bs(2082, 1, 1));
  assert.deepEqual(adToBs(new Date(2026, 3, 14)), bs(2083, 1, 1));
  assert.deepEqual(adToBs(new Date(2026, 11, 16)), bs(2083, 9, 1)); // 1 Poush 2083
  assert.deepEqual(adToBs(new Date(1943, 3, 14)), bs(2000, 1, 1));
  assert.deepEqual(adToBs(new Date(2015, 8, 20)), bs(2072, 6, 3)); // constitution day
  assert.deepEqual(adToBs(new Date(2020, 3, 13)), bs(2077, 1, 1));
  // Shrawan 1 = fiscal year start.
  assert.deepEqual(adToBs(new Date(2026, 6, 16)), bs(2083, 3, 32));
  assert.deepEqual(adToBs(new Date(2026, 6, 17)), bs(2083, 4, 1));
  assert.equal(fiscalYearOf(new Date(2026, 6, 16)).label, '2082/83');
  assert.equal(fiscalYearOf(new Date(2026, 6, 17)).label, '2083/84');
  assert.equal(fiscalYearOf(new Date(2026, 11, 29)).label, '2083/84');
  const back = bsToAd(2083, 9, 14);
  assert.equal(back.getFullYear(), 2026);
  assert.equal(back.getMonth(), 11);
  assert.equal(back.getDate(), 29);
});

test('Nepal PAN validation + bill number format', () => {
  assert.equal(isValidNepalPan('123456789'), true);
  assert.equal(isValidNepalPan('12345678'), false);
  assert.equal(isValidNepalPan('1234567890'), false);
  assert.equal(isValidNepalPan('ABCDE1234F'), false); // Indian PAN is not Nepal PAN
  assert.equal(isValidNepalPan(''), false);
  assert.equal(formatBillNumber('', '2083/84', 1), '2083/84-0001');
  assert.equal(formatBillNumber('NFS', '2083/84', 142), 'NFS-2083/84-0142');
  assert.equal(formatBillNumber(null, '2083/84', 10000), '2083/84-10000');
});

test('amount in words: lakh/crore, paisa, Nepali', () => {
  assert.equal(amountInWordsEn(0), 'Zero Only');
  assert.equal(amountInWordsEn(999), 'Nine Hundred Ninety Nine Only');
  assert.equal(amountInWordsEn(1000), 'One Thousand Only');
  assert.equal(amountInWordsEn(100000), 'One Lakh Only');
  assert.equal(amountInWordsEn(10000000), 'One Crore Only');
  assert.equal(amountInWordsEn(1234.56), 'One Thousand Two Hundred Thirty Four and Fifty Six Paisa Only');
  assert.equal(amountInWordsNe(1234.56), 'एक हजार दुई सय चौंतीस छपन्न पैसा मात्र');
  assert.equal(amountInWordsNeRoman(100000), 'Ek Lakh Matra');
});

test('bill counter: floor only forward, FY rollover resets sequence', async () => {
  // In-memory stub honouring the SQL semantics; real SQL is exercised by
  // the API test below.
  const counters = new Map();
  const tx = {
    $executeRaw: async (_strings, fy, floor) => {
      if (!counters.has(fy)) counters.set(fy, floor);
    },
    $queryRaw: async (_strings, floor, fy) => {
      const seq = Math.max(counters.get(fy) ?? floor, floor);
      counters.set(fy, seq + 1);
      return [{ seq }];
    },
  };
  const settings = { billPrefix: 'NFS', billStartNumber: 50, billStartFiscalYear: '2083/84' };
  const a = await allocateBillNumber(tx, settings, new Date(2026, 11, 29));
  assert.equal(a.invoiceNumber, 'NFS-2083/84-0050'); // starting floor respected
  const b = await allocateBillNumber(tx, settings, new Date(2026, 11, 29));
  assert.equal(b.invoiceNumber, 'NFS-2083/84-0051');
  // Lowering the start number later never goes backwards / reuses.
  const c = await allocateBillNumber(tx, { ...settings, billStartNumber: 1 }, new Date(2026, 11, 29));
  assert.equal(c.invoiceNumber, 'NFS-2083/84-0052');
  // Next fiscal year (Shrawan 2084) resets to 1; old floor does not apply.
  const d = await allocateBillNumber(tx, settings, bsToAd(2084, 4, 1));
  assert.equal(d.invoiceNumber, 'NFS-2084/85-0001');
});

test('Codes QR sizing: presets, explicit mm, module size, normalize', () => {
  const inner = { innerWmm: 46, innerHmm: 26 }; // 50x30 label, 2mm padding
  const size = (preset, mode = 'both', qrSizeMm = 0, extra = {}) =>
    resolveQrSizeMm({ layout: { qrSizePreset: preset, qrSizeMm }, mode, ...inner, ...extra });
  assert.ok(Math.abs(size('small') - 13.8) < 0.01);
  assert.ok(Math.abs(size('medium') - 18.4) < 0.01);
  assert.ok(Math.abs(size('large') - 20.5) < 0.01); // capped: barcode keeps 24mm
  assert.ok(Math.abs(size('xlarge') - 24.5) < 0.01);
  assert.ok(size('large') > 46 * 0.38, 'default large beats the old 38% cap');
  assert.equal(size('large', 'both', 15), 15); // explicit mm wins
  assert.equal(size('large', 'qr', 0, { codeHmm: 15 }), 15);
  assert.ok(qrModuleMm(size('large'), 7) >= 0.33, 'module size scannable');
  assert.deepEqual(Object.keys(QR_PRESETS), ['small', 'medium', 'large', 'xlarge']);
  const layout = normalizeLayout({ qrSizePreset: 'xlarge', qrSizeMm: 999 });
  assert.equal(layout.qrSizePreset, 'xlarge');
  assert.equal(layout.qrSizeMm, 200); // clamped
  assert.equal(normalizeLayout({}).qrSizePreset, 'large');
  assert.equal(normalizeLayout({ qrSizePreset: 'huge' }).qrSizePreset, 'large');
});

test('Codes PDF smoke: large QR in both/qr/barcode/info modes', async () => {
  const item = { productName: 'Shoes', nfsCode: 'NFS-001', sku: 'SH-1', barcodeType: 'CODE128', barcodeValue: '890000000101', qrPayload: 'NFS-001', price: 2000, copies: 2, barcode: true, qr: true };
  for (const mode of ['both', 'qr', 'barcode', 'info']) {
    const layout = normalizeLayout({ qrSizePreset: 'xlarge' });
    const { buffer } = await renderLabelPdfBuffer({ items: [item], mode, layout, symbol: 'Rs.' });
    assert.ok(Buffer.isBuffer(buffer) && buffer.subarray(0, 4).toString() === '%PDF', mode);
    assert.ok(buffer.length > 1000, mode);
  }
});

test('renderers: VAT vs PAN titles, copy, cancelled (unit)', async () => {
  const shop = {
    shopName: 'Nischal Fancy Store', address1: 'Tokha', city: 'Kathmandu', phone: '9800000000',
    panNumber: '123456789', vatRegistered: true, currencySymbol: 'Rs.', exchangeValidityDays: 7,
    signatoryName: 'Nischal', showBsDate: true,
  };
  const invoice = {
    invoiceNumber: 'NFS-2083/84-0001', createdAt: new Date(2026, 11, 29, 10, 15),
    customerName: 'Buyer Co', customerPhone: '9811111111', customerAddress: 'Baneshwor',
    customerPan: '987654321', sellerPan: '123456789', isVatInvoice: true,
    subtotal: 11300, discountAmount: 0, taxAmount: 1300, totalAmount: 11300,
    amountPaid: 11300, changeDue: 0, paymentMethod: 'CASH', cashierName: 'Owner',
    status: 'COMPLETED',
    items: [{ name: 'Shoes', quantity: 1, unit: 'pair', price: 11300, total: 11300, taxRate: 13, hsCode: '6401' }],
  };
  const html = buildReceiptHtml({ shop, invoice });
  for (const needle of ['TAX INVOICE', 'कर बीजक', 'VAT No.: 123456789', '2083-09-14', 'Buyer PAN: 987654321',
    'Taxable Amount', '10000.00', 'VAT 13%', '1300.00', 'HS 6401', 'Rupees Eleven Thousand Three Hundred Only']) {
    assert.ok(html.includes(needle), `HTML missing ${needle}`);
  }
  assert.ok(!html.includes('COPY OF ORIGINAL'));
  assert.ok(buildReceiptHtml({ shop, invoice, copy: true }).includes('COPY OF ORIGINAL'));
  const cancelled = buildReceiptHtml({ shop, invoice: { ...invoice, status: 'CANCELLED', cancelReason: 'Wrong item' } });
  assert.ok(cancelled.includes('CANCELLED') && cancelled.includes('Wrong item'));

  const panHtml = buildReceiptHtml({
    shop: { ...shop, vatRegistered: false },
    invoice: { ...invoice, isVatInvoice: false, taxAmount: 0, totalAmount: 11300 },
  });
  assert.ok(panHtml.includes('INVOICE / बीजक') && panHtml.includes('PAN No.: 123456789'));
  assert.ok(!panHtml.includes('TAX INVOICE') && !panHtml.includes('Taxable Amount'));

  const esc = buildReceiptEscPos({ shop, invoice, copy: true }).toString('latin1');
  for (const needle of ['VAT No.', 'TAX INVOICE / Kar Bijak', 'COPY OF ORIGINAL', '2083-09-14 BS',
    'Buyer PAN: 987654321', 'Taxable', 'VAT 13%']) {
    assert.ok(esc.includes(needle), `ESC/POS missing ${needle}`);
  }
  for (const [fn, args] of [
    [buildReceiptPdf, { shop, invoice, copy: true }],
    [buildInvoicePdf, { shop, invoice, pageSize: 'A4' }],
    [buildInvoicePdf, { shop, invoice, copy: true, pageSize: 'A5' }],
  ]) {
    const pdf = await fn(args);
    assert.ok(Buffer.isBuffer(pdf) && pdf.subarray(0, 4).toString() === '%PDF' && pdf.length > 1000);
  }
});

test('Nepal billing API: settings, sequence, VAT buyer rule, cancel, copy, search', async () => {
  const srv = await startServer(4199);
  try {
    const admin = client(srv.base);
    await admin.post('/api/auth/register', { name: 'Owner', email: 'o@example.com', password: PW });
    await admin.post('/api/auth/login', { email: 'o@example.com', password: PW });
    const created = await admin.post('/api/settings', {
      shopName: 'Nischal Fancy Store', address1: 'Tokha', city: 'Kathmandu', currencyCode: 'NPR',
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));

    const product = (await admin.post('/api/products', {
      barcode: '890000000202', name: 'Jacket', purchasePrice: 5000, sellingPrice: 11300, stock: 20, hsn: '6101',
    })).data;
    const cheap = (await admin.post('/api/products', {
      barcode: '890000000203', name: 'Cap', purchasePrice: 100, sellingPrice: 500, stock: 20,
    })).data;

    // Legacy shop (no PAN): old INV- numbering untouched.
    const legacy = await admin.post('/api/invoices', { items: [{ productId: cheap.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 500 });
    assert.equal(legacy.status, 201, JSON.stringify(legacy.data));
    assert.match(legacy.data.invoiceNumber, /^INV-\d{4}-\d{5}$/);

    // Invalid PAN and VAT-without-PAN are rejected.
    const badPan = await admin.put('/api/settings', { panNumber: '12345', confirmPassword: PW });
    assert.equal(badPan.status, 400, JSON.stringify(badPan.data));
    const vatNoPan = await admin.put('/api/settings', { vatRegistered: true, confirmPassword: PW });
    assert.equal(vatNoPan.status, 400, JSON.stringify(vatNoPan.data));

    // PAN-only mode: GST forced off, prefix + start floor saved.
    const fy = fiscalYearOf(new Date()).label;
    const panPut = await admin.put('/api/settings', {
      panNumber: '123456789', vatRegistered: false, billPrefix: 'nfs',
      billStartNumber: 7, billStartFiscalYear: fy, showBsDate: true, confirmPassword: PW,
    });
    assert.equal(panPut.status, 200, JSON.stringify(panPut.data));
    assert.equal(panPut.data.gstEnabled, false);
    assert.equal(panPut.data.billPrefix, 'NFS');

    const panSale = await admin.post('/api/invoices', { items: [{ productId: cheap.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 500 });
    assert.equal(panSale.status, 201, JSON.stringify(panSale.data));
    assert.equal(panSale.data.invoiceNumber, `NFS-${fy}-0007`); // start floor
    assert.equal(panSale.data.taxAmount, 0, 'PAN bill charges no VAT');
    assert.equal(panSale.data.sellerPan, '123456789');
    assert.equal(panSale.data.isVatInvoice, false);
    const panSale2 = await admin.post('/api/invoices', { items: [{ productId: cheap.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 500 });
    assert.equal(panSale2.data.invoiceNumber, `NFS-${fy}-0008`); // sequential, no gap

    // VAT mode: gstEnabled + 13% default switched on by normalization.
    const vatPut = await admin.put('/api/settings', { vatRegistered: true, confirmPassword: PW });
    assert.equal(vatPut.status, 200, JSON.stringify(vatPut.data));
    assert.equal(vatPut.data.gstEnabled, true);
    assert.equal(vatPut.data.defaultTaxRate, 13);

    // Rs 11,300 VAT sale without buyer details -> rejected (full invoice rule).
    const noBuyer = await admin.post('/api/invoices', { items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 11300 });
    assert.equal(noBuyer.status, 400, JSON.stringify(noBuyer.data));
    assert.match(noBuyer.data.error, /buyer name, address and 9-digit PAN/);
    // Buyer PAN without address -> rejected even below threshold path.
    const panOnly = await admin.post('/api/invoices', {
      items: [{ productId: cheap.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 500,
      customerName: 'Buyer Co', customerPan: '987654321',
    });
    assert.equal(panOnly.status, 400, JSON.stringify(panOnly.data));

    const vatSale = await admin.post('/api/invoices', {
      items: [{ productId: product.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 11300,
      customerName: 'Buyer Co', customerPhone: '9811111111',
      customerAddress: 'Baneshwor', customerPan: '987654321',
    });
    assert.equal(vatSale.status, 201, JSON.stringify(vatSale.data));
    assert.equal(vatSale.data.invoiceNumber, `NFS-${fy}-0009`);
    assert.equal(vatSale.data.isVatInvoice, true);
    assert.equal(vatSale.data.customerPan, '987654321');
    assert.equal(vatSale.data.customerAddress, 'Baneshwor');
    // 13% VAT backed out of the inclusive MRP: 11300 -> taxable 10000, VAT 1300.
    assert.equal(vatSale.data.totalAmount, 11300);
    assert.equal(vatSale.data.taxAmount, 1300);
    const detail = await admin.get(`/api/invoices/${vatSale.data.id}`);
    assert.equal(detail.data.items[0].hsCode, '6101', 'HS code snapshot on bill line');

    // Customer record learned PAN/address for autofill + search by buyer PAN.
    const found = await admin.get('/api/invoices?q=987654321');
    assert.ok(found.data.some((i) => i.id === vatSale.data.id), 'search by buyer PAN');
    const byBill = await admin.get(`/api/invoices?q=${encodeURIComponent(`NFS-${fy}-0009`)}`);
    assert.ok(byBill.data.some((i) => i.id === vatSale.data.id), 'search by bill number');

    // Print: original vs copy marking on HTML + PDF.
    const orig = await admin.get(`/api/print/${vatSale.data.id}/receipt`);
    assert.ok(orig.data.toString().includes('TAX INVOICE'));
    assert.ok(!orig.data.toString().includes('COPY OF ORIGINAL'));
    const copy = await admin.get(`/api/print/${vatSale.data.id}/receipt?copy=1`);
    assert.ok(copy.data.toString().includes('COPY OF ORIGINAL'));
    const a5 = await admin.get(`/api/print/${vatSale.data.id}/pdf?layout=a5&copy=1`);
    assert.equal(a5.data.subarray(0, 4).toString(), '%PDF');

    // Concurrency-ish: parallel checkouts get unique gapless numbers.
    const parallel = await Promise.all([1, 2, 3].map(() =>
      admin.post('/api/invoices', { items: [{ productId: cheap.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 500 })));
    const seqs = parallel.map((r) => r.data.billSeq).sort((x, y) => x - y);
    assert.deepEqual(seqs, [10, 11, 12]);

    // Cancel: cashier forbidden, reason required, stock reversed, number kept.
    const mkUser = await admin.post('/api/auth/users', {
      name: 'Cashier', email: 'c@example.com', password: PW, role: 'cashier', permissions: [], confirmPassword: PW,
    });
    assert.ok([200, 201].includes(mkUser.status), JSON.stringify(mkUser.data));
    const cashier = client(srv.base);
    await cashier.post('/api/auth/login', { email: 'c@example.com', password: PW });
    const cashierCancel = await cashier.post(`/api/invoices/${vatSale.data.id}/cancel`, { reason: 'test', confirmPassword: PW });
    assert.equal(cashierCancel.status, 403, JSON.stringify(cashierCancel.data));
    const noReason = await admin.post(`/api/invoices/${vatSale.data.id}/cancel`, { confirmPassword: PW });
    assert.equal(noReason.status, 400, JSON.stringify(noReason.data));

    const stockOf = async (id) => (await admin.get('/api/products')).data.find((p) => p.id === id).stock;
    const stockBefore = await stockOf(product.id);
    const summaryBefore = (await admin.get('/api/invoices/summary')).data;
    const cancelled = await admin.post(`/api/invoices/${vatSale.data.id}/cancel`, {
      reason: 'Wrong item billed', confirmPassword: PW,
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(cancelled.data.status, 'CANCELLED');
    assert.equal(cancelled.data.invoiceNumber, `NFS-${fy}-0009`, 'number kept');
    const stockAfter = await stockOf(product.id);
    assert.equal(stockAfter, stockBefore + 1, 'stock restored');
    const summaryAfter = (await admin.get('/api/invoices/summary')).data;
    assert.equal(summaryAfter.totalRevenue, summaryBefore.totalRevenue - 11300, 'cancelled excluded from totals');

    const again = await admin.post(`/api/invoices/${vatSale.data.id}/cancel`, { reason: 'again', confirmPassword: PW });
    assert.equal(again.status, 409);
    const ret = await admin.post('/api/returns', {
      invoiceId: vatSale.data.id, items: [{ invoiceItemId: detail.data.items[0].id, quantity: 1 }],
      refundMethod: 'CASH', confirmPassword: PW,
    });
    assert.equal(ret.status, 409, JSON.stringify(ret.data));

    // Next bill continues the sequence — cancelled number never reused.
    const next = await admin.post('/api/invoices', { items: [{ productId: cheap.id, quantity: 1 }], paymentMethod: 'CASH', amountPaid: 500 });
    assert.equal(next.data.invoiceNumber, `NFS-${fy}-0013`);
    // Cancelled bill still listed + watermarked on reprint.
    const list = await admin.get('/api/invoices?q=987654321');
    assert.ok(list.data.some((i) => i.id === vatSale.data.id && i.status === 'CANCELLED'));
    const reprint = await admin.get(`/api/print/${vatSale.data.id}/receipt?copy=1`);
    assert.ok(reprint.data.toString().includes('CANCELLED'));
  } finally {
    srv.stop();
  }
});
