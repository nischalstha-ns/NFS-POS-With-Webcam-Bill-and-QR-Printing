// Bill PAN + footer centering (AUDIT_REPORTS/55).
// Bug: a valid 9-digit Nepal PAN with gstEnabled left on fell back to
// 'legacy' billing, and renderers gated the PAN line on Nepal mode, so
// the PAN silently vanished from bills. A4/A5 also buried the receipt
// footer left-aligned inside the TERMS block instead of centering it.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const PDFDocument = require('pdfkit');
const { billingMode } = require('../src/lib/nepalBilling');
const { buildReceiptHtml } = require('../src/lib/receipt');
const { buildReceiptPdf } = require('../src/lib/pdf');
const { buildInvoicePdf } = require('../src/lib/pdfInvoice');
const { buildReceiptEscPos } = require('../src/lib/escposReceipt');
const { computeSale } = require('../src/lib/pricing');

const PAN = '123456789';
const FOOTER = 'Thank You! Visit Again.';
// The legacy trap: PAN configured, GST toggle still on, old invoice with
// no sellerPan snapshot.
const trapShop = {
  shopName: 'Nischal Fancy Store', address1: 'Tokha', city: 'Kathmandu',
  phone: '9800000000', panNumber: PAN, gstEnabled: true, gstNumber: '',
  vatRegistered: false, currencySymbol: 'Rs.', currencyCode: 'NPR',
  exchangeValidityDays: 7, receiptFooter: FOOTER, termsText: 'Goods once sold are not returnable.',
  showBsDate: true, signatoryName: 'Nischal',
};
const oldInvoice = {
  invoiceNumber: 'INV-2026-00001', createdAt: new Date(2026, 11, 29, 10, 15),
  customerName: 'Buyer', sellerPan: null, isVatInvoice: false,
  subtotal: 1000, discountAmount: 0, taxAmount: 0, totalAmount: 1000,
  amountPaid: 1000, changeDue: 0, dueAmount: 0, refundValue: 0,
  returnValue: 0, creditApplied: 0, previousDuePaid: 0, loyaltyDiscount: 0,
  paymentMethod: 'CASH', status: 'COMPLETED',
  items: [{ name: 'Shoes', quantity: 1, price: 1000, total: 1000, taxRate: 0 }],
};

// pdfkit emits Flate-compressed content streams with hex TJ strings and a
// Tm position per text run; decode both so tests assert real printed text
// and real positions, not just "%PDF" smoke.
function pdfTextRuns(pdf) {
  const raw = pdf.toString('latin1');
  const runs = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = streamRe.exec(raw))) {
    let content;
    try { content = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { continue; }
    const runRe = /1 0 0 1 ([\d.]+) ([\d.]+) Tm[\s\S]*?\[([^\]]*)\] TJ/g;
    let r;
    while ((r = runRe.exec(content))) {
      const text = [...r[3].matchAll(/<([0-9a-fA-F]+)>/g)]
        .map((h) => Buffer.from(h[1], 'hex').toString('latin1'))
        .join('');
      if (text) runs.push({ x: Number(r[1]), y: Number(r[2]), text });
    }
  }
  return runs;
}
const pdfText = (pdf) => pdfTextRuns(pdf).map((r) => r.text).join('\n');
function textWidth(text, size) {
  const doc = new PDFDocument({ autoFirstPage: false });
  return doc.font('Helvetica').fontSize(size).widthOfString(text);
}

test('billingMode: valid Nepal PAN wins over gstEnabled; Indian PAN and Spanish vf stay legacy', () => {
  assert.equal(billingMode(trapShop), 'pan');
  assert.equal(billingMode({ ...trapShop, gstEnabled: false }), 'pan');
  assert.equal(billingMode({ ...trapShop, vatRegistered: true }), 'vat');
  assert.equal(billingMode({ ...trapShop, panNumber: 'ABCDE1234F' }), 'legacy'); // Indian PAN
  assert.equal(billingMode({ ...trapShop, panNumber: '' }), 'legacy');
  assert.equal(billingMode({ ...trapShop, panNumber: null, gstEnabled: false }), 'legacy');
  // Spanish VERI*FACTU shop: unaffected even with a 9-digit panNumber.
  assert.equal(billingMode({ ...trapShop, vfEnabled: true }), 'legacy');
  assert.equal(billingMode({ ...trapShop, vfEnabled: true }, { sellerPan: PAN }), 'legacy');
  // Old invoice snapshot still decides when settings have no PAN.
  assert.equal(billingMode({ panNumber: null }, { sellerPan: PAN }), 'pan');
  assert.equal(billingMode({ panNumber: null }, { sellerPan: PAN, isVatInvoice: true }), 'vat');
});

test('PAN prints in every renderer: gstEnabled trap + old invoice sellerPan null fallback', async () => {
  const html = buildReceiptHtml({ shop: trapShop, invoice: oldInvoice });
  assert.ok(html.includes(`PAN No.: ${PAN}`), 'HTML PAN line');
  assert.equal(html.split(PAN).length - 1, 1, 'HTML PAN exactly once');

  const thermal = pdfText(await buildReceiptPdf({ shop: trapShop, invoice: oldInvoice }));
  assert.ok(thermal.includes(`PAN No. ${PAN}`), `thermal PDF PAN line:\n${thermal}`);

  for (const pageSize of ['A4', 'A5']) {
    const a4 = pdfText(await buildInvoicePdf({ shop: trapShop, invoice: oldInvoice, pageSize }));
    assert.ok(a4.includes(`PAN No. ${PAN}`), `${pageSize} PDF PAN line:\n${a4}`);
    assert.equal(a4.split(PAN).length - 1, 1, `${pageSize} PAN exactly once (no legacy-fallback duplicate)`);
  }

  const esc = buildReceiptEscPos({ shop: trapShop, invoice: oldInvoice }).toString('latin1');
  assert.ok(esc.includes(`PAN No. ${PAN}`), 'ESC/POS PAN line');
});

test('legacy GST shop prints GSTIN and configured PAN once each; Spanish prints NIF only', async () => {
  const gstShop = { ...trapShop, panNumber: 'ABCDE1234F', gstNumber: '22ABCDE1234F1Z5' };
  const html = buildReceiptHtml({ shop: gstShop, invoice: oldInvoice });
  assert.ok(html.includes('PAN No.: ABCDE1234F'), 'HTML legacy PAN');
  assert.ok(html.includes('GSTIN: 22ABCDE1234F1Z5'), 'HTML GSTIN');
  const a4 = pdfText(await buildInvoicePdf({ shop: gstShop, invoice: oldInvoice }));
  assert.ok(a4.includes('PAN No. ABCDE1234F') && a4.includes('GSTIN: 22ABCDE1234F1Z5'), 'A4 GSTIN+PAN');
  assert.equal(a4.split('ABCDE1234F').length - 1, 2, 'PAN once + inside GSTIN once, no duplicate line');

  const esShop = { ...trapShop, vfEnabled: true, vfNif: 'B12345678', currencyCode: 'EUR' };
  const esHtml = buildReceiptHtml({ shop: esShop, invoice: oldInvoice });
  assert.ok(esHtml.includes('NIF: B12345678'), 'Spanish NIF');
  assert.ok(!esHtml.includes(PAN), 'Spanish bill carries no Nepal PAN');
  const esA4 = pdfText(await buildInvoicePdf({ shop: esShop, invoice: oldInvoice }));
  assert.ok(esA4.includes('NIF: B12345678') && !esA4.includes(PAN), 'Spanish A4 NIF only');
});

test('no PAN configured: no PAN line and no fake PAN anywhere', async () => {
  const shop = { ...trapShop, panNumber: null, gstEnabled: false };
  const html = buildReceiptHtml({ shop, invoice: oldInvoice });
  assert.ok(!html.includes('PAN No.'), 'HTML has no PAN line');
  assert.ok(!pdfText(await buildReceiptPdf({ shop, invoice: oldInvoice })).includes('PAN No.'), 'thermal no PAN');
  assert.ok(!pdfText(await buildInvoicePdf({ shop, invoice: oldInvoice })).includes('PAN No.'), 'A4 no PAN');
  assert.ok(!buildReceiptEscPos({ shop, invoice: oldInvoice }).toString('latin1').includes('PAN No.'), 'ESC/POS no PAN');
});

test('footer centered in HTML, thermal PDF, A4/A5 PDF and ESC/POS; A4 terms stay left', async () => {
  const html = buildReceiptHtml({ shop: trapShop, invoice: oldInvoice });
  assert.match(html, /\.footer \{ text-align: center;/, 'HTML footer CSS centered');
  assert.ok(html.includes(`<p class="footer">${FOOTER}</p>`), 'HTML footer element');

  const escLines = buildReceiptEscPos({ shop: trapShop, invoice: oldInvoice }).toString('latin1').split('\n');
  const escFooter = escLines.find((l) => l.includes(FOOTER));
  assert.ok(escFooter, 'ESC/POS footer present');
  const leftPad = escFooter.length - escFooter.trimStart().length;
  const rightPad = escFooter.length - escFooter.trimEnd().length;
  assert.ok(Math.abs(leftPad - rightPad) <= 1 && leftPad > 0, `ESC/POS footer padded centered: ${JSON.stringify(escFooter)}`);

  // Thermal PDF: footer run x is the centered position on the 227pt page.
  const thermalRuns = pdfTextRuns(await buildReceiptPdf({ shop: trapShop, invoice: oldInvoice }));
  const tFooter = thermalRuns.find((r) => r.text === FOOTER);
  assert.ok(tFooter, 'thermal footer run');
  assert.ok(Math.abs(tFooter.x + textWidth(FOOTER, 8) / 2 - 227 / 2) < 1.5, `thermal footer centered x=${tFooter.x}`);

  for (const [pageSize, pageW] of [['A4', 595.28], ['A5', 419.53]]) {
    const runs = pdfTextRuns(await buildInvoicePdf({ shop: trapShop, invoice: oldInvoice, pageSize }));
    const footer = runs.find((r) => r.text === FOOTER);
    assert.ok(footer, `${pageSize} footer run`);
    assert.ok(
      Math.abs(footer.x + textWidth(FOOTER, 9) / 2 - pageW / 2) < 1.5,
      `${pageSize} footer centered on page x=${footer.x}`
    );
    // Terms + exchange note are separate left-aligned runs, footer not in them.
    const terms = runs.find((r) => r.text.includes('Goods once sold'));
    assert.ok(terms && !terms.text.includes(FOOTER), `${pageSize} terms separate from footer`);
    assert.ok(terms.x < pageW * 0.2, `${pageSize} terms left x=${terms.x}`);
    assert.ok(runs.map((r) => r.text).join(' ').replace(/\s+/g, ' ').includes('Exchange within 7 days'), `${pageSize} exchange note present`);
    assert.ok(footer.y < terms.y, `${pageSize} footer below terms (PDF y grows upward)`);
  }
});

test('PAN-only pricing charges no tax even with gstEnabled left on', () => {
  const lines = [{ product: { sellingPrice: 1130, taxRate: 13 }, quantity: 1 }];
  const panSale = computeSale(lines, { settings: trapShop });
  assert.equal(panSale.taxAmount, 0);
  assert.equal(panSale.items[0].taxRate, 0);
  assert.equal(panSale.totalAmount, 1130);
  const gstSale = computeSale(lines, { settings: { ...trapShop, panNumber: 'ABCDE1234F' } });
  assert.ok(gstSale.taxAmount > 0, 'Indian GST shop still backs GST out');
  const vatSale = computeSale(lines, { settings: { ...trapShop, vatRegistered: true } });
  assert.equal(vatSale.taxAmount, 130, 'VAT shop still charges 13% inside MRP');
});
