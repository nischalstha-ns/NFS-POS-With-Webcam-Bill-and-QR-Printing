// Vector label PDF rendering with pdfkit. Barcodes are drawn as filled
// rectangles from module bit patterns (lib/codes/engine) and QR codes from
// qrcode.create() module matrices — no raster images, so bars stay crisp
// at any printer DPI. Quiet zones are honoured on both sides.
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { encodeBarcode } = require('./engine');
const { computeLayout, normalizeMode, resolveQrSizeMm, QR_GAP_MM } = require('./layout');

const MM = 72 / 25.4; // points per mm

function pdfFilename(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `NFS_Codes_${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}-${p(date.getMinutes())}.pdf`;
}

function drawBarcode(doc, type, value, x, y, w, h) {
  const { bits, quietModules } = encodeBarcode(type, value);
  const total = bits.length + quietModules * 2;
  const moduleW = w / total;
  doc.save().fillColor('#000');
  let runStart = null;
  for (let i = 0; i <= bits.length; i++) {
    if (bits[i] === '1' && runStart === null) runStart = i;
    if (bits[i] !== '1' && runStart !== null) {
      doc.rect(x + (quietModules + runStart) * moduleW, y, (i - runStart) * moduleW, h).fill();
      runStart = null;
    }
  }
  doc.restore();
  return bits.length;
}

function drawQr(doc, payload, x, y, size) {
  // Short payloads (NFS code / barcode) get EC level Q for damage
  // tolerance without growing the module count much; long payloads stay
  // at M so modules stay as large as possible. Pure black on white.
  const text = String(payload);
  const qr = QRCode.create(text, { errorCorrectionLevel: text.length <= 80 ? 'Q' : 'M' });
  const n = qr.modules.size;
  const quiet = 4; // modules — full spec quiet zone, inside the QR size
  const cell = size / (n + quiet * 2);
  doc.save().fillColor('#fff').rect(x, y, size, size).fill().fillColor('#000');
  for (let row = 0; row < n; row++) {
    let runStart = null;
    for (let col = 0; col <= n; col++) {
      const on = col < n && qr.modules.data[row * n + col];
      if (on && runStart === null) runStart = col;
      if (!on && runStart !== null) {
        doc.rect(x + (quiet + runStart) * cell, y + (quiet + row) * cell, (col - runStart) * cell, cell).fill();
        runStart = null;
      }
    }
  }
  doc.restore();
  return n;
}

const trunc = (doc, text, width) => {
  let s = String(text ?? '');
  if (doc.widthOfString(s) <= width) return s;
  while (s.length > 1 && doc.widthOfString(`${s}…`) > width) s = s.slice(0, -1);
  return `${s}…`;
};

// One label. item: snapshot {productName, sku, nfsCode, barcodeType,
// barcodeValue, qrPayload, price, variantLabel, barcode, qr}
//
// QR sizing (audit 50): the old layout capped the QR at 38% of the label
// width AND at the leftover code height after name + three reserved text
// lines — about 7.8mm on a 50x30 label, too small to scan comfortably.
// Now: both mode gives the QR a full-height column on the right (preset
// fraction of width, capped so the barcode keeps >=24mm, 20mm at XL);
// QR-only mode centres the biggest QR that fits after a compact name/text
// block (NFS code + price share one line). Preset/slider live in the
// layout (qrSizePreset / qrSizeMm) — see resolveQrSizeMm in layout.js.
function drawLabel(doc, item, layout, mode, xMm, yMm, symbol = '') {
  const x = xMm * MM;
  const y = yMm * MM;
  const w = layout.labelWidthMm * MM;
  const h = layout.labelHeightMm * MM;
  const pad = layout.paddingMm * MM;
  doc.save();
  if (layout.rotation === 90) {
    doc.translate(x + w / 2, y + h / 2).rotate(90).translate(-(x + w / 2), -(y + h / 2));
  }
  if (layout.border) doc.rect(x, y, w, h).lineWidth(0.5).strokeColor('#999').stroke();
  const innerX = x + pad;
  const innerW = Math.max(10, w - pad * 2);
  const innerY = y + pad;
  const innerH = Math.max(10, h - pad * 2);
  const bottom = y + h - pad;
  const show = layout.show;

  const wantBarcode = (mode === 'barcode' || mode === 'both') && item.barcode !== false && item.barcodeValue;
  const wantQr = (mode === 'qr' || mode === 'both') && item.qr !== false && item.qrPayload;

  // Compact text lines under the codes: NFS code + price share a line.
  const priceText = show.price && item.price != null ? `${symbol} ${Number(item.price).toFixed(2)}`.trim() : null;
  const mainLine = [show.nfs && item.nfsCode ? item.nfsCode : null, priceText].filter(Boolean).join('   ') || null;
  const textLines = [mainLine, show.sku && item.sku ? `SKU: ${item.sku}` : null].filter(Boolean);
  const LINE_H = 9.5;
  const drawTextLines = (tx, ty, tw) => {
    let cy = ty;
    for (const line of textLines) {
      if (cy + 8 > bottom + 2) break;
      const bold = line === mainLine && Boolean(item.nfsCode);
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 9 : 7.5).fillColor('#000');
      doc.text(trunc(doc, line, tw), tx, cy, { width: tw, align: 'center', lineBreak: false });
      cy += LINE_H;
    }
    return cy;
  };
  const drawNameBlock = (tx, ty, tw) => {
    let cy = ty;
    if (show.logo) {
      doc.font('Helvetica-Bold').fontSize(Math.min(10, h * 0.12)).fillColor('#000')
        .text('NFS', tx, cy, { width: tw, align: 'center', lineBreak: false });
      cy += Math.min(12, h * 0.14);
    }
    if (show.name && item.productName) {
      doc.font('Helvetica-Bold').fontSize(Math.max(6, Math.min(11, h * 0.13))).fillColor('#000');
      doc.text(trunc(doc, item.productName, tw), tx, cy, { width: tw, align: 'center', lineBreak: false });
      cy += Math.max(8, Math.min(12, h * 0.14));
    }
    if (show.variant && item.variantLabel) {
      doc.font('Helvetica').fontSize(7).fillColor('#333');
      doc.text(trunc(doc, item.variantLabel, tw), tx, cy, { width: tw, align: 'center', lineBreak: false });
      cy += 9;
    }
    return cy;
  };

  if (wantBarcode && wantQr) {
    const qrSizeMm = resolveQrSizeMm({
      layout, mode: 'both',
      innerWmm: innerW / MM, innerHmm: innerH / MM,
    });
    const qrSize = qrSizeMm * MM;
    const leftW = Math.max(24, innerW - qrSize - QR_GAP_MM * MM);
    // QR: full-height right column, vertically centred.
    drawQr(doc, item.qrPayload, innerX + innerW - qrSize, innerY + Math.max(0, (innerH - qrSize) / 2), qrSize);
    let cy = drawNameBlock(innerX, innerY, leftW);
    const reserved = textLines.length * LINE_H + (show.barcodeText ? 9 : 0);
    const barcodeH = Math.max(10, bottom - cy - reserved);
    try { drawBarcode(doc, item.barcodeType || 'CODE128', item.barcodeValue, innerX, cy, leftW, barcodeH); } catch { /* invalid snapshot: leave blank, item already flagged */ }
    cy += barcodeH;
    if (show.barcodeText) {
      doc.font('Courier').fontSize(7).fillColor('#000')
        .text(trunc(doc, item.barcodeValue, leftW), innerX, cy, { width: leftW, align: 'center', lineBreak: false });
      cy += 9;
    }
    drawTextLines(innerX, cy, leftW);
  } else if (wantQr) {
    let cy = drawNameBlock(innerX, innerY, innerW);
    const reserved = textLines.length * LINE_H;
    const codeH = Math.max(12, bottom - cy - reserved);
    const qrSizeMm = resolveQrSizeMm({
      layout, mode: 'qr',
      innerWmm: innerW / MM, innerHmm: innerH / MM, codeHmm: codeH / MM,
    });
    const qrSize = qrSizeMm * MM;
    drawQr(doc, item.qrPayload, innerX + (innerW - qrSize) / 2, cy + Math.max(0, (codeH - qrSize) / 2), qrSize);
    drawTextLines(innerX, bottom - reserved, innerW);
  } else if (wantBarcode) {
    let cy = drawNameBlock(innerX, innerY, innerW);
    const reserved = textLines.length * LINE_H + (show.barcodeText ? 9 : 0);
    const codeH = Math.max(12, bottom - cy - reserved);
    try { drawBarcode(doc, item.barcodeType || 'CODE128', item.barcodeValue, innerX, cy, innerW, Math.max(10, codeH - (show.barcodeText ? 9 : 0))); } catch { /* see above */ }
    if (show.barcodeText) {
      doc.font('Courier').fontSize(7.5).fillColor('#000')
        .text(trunc(doc, item.barcodeValue, innerW), innerX, cy + codeH - 9, { width: innerW, align: 'center', lineBreak: false });
    }
    drawTextLines(innerX, cy + codeH, innerW);
  } else if (mode === 'info') {
    let cy = drawNameBlock(innerX, innerY, innerW);
    doc.font('Helvetica').fontSize(8).fillColor('#333');
    const lines = [item.barcodeValue, item.qrPayload].filter(Boolean);
    for (const line of lines) {
      doc.text(trunc(doc, line, innerW), innerX, cy, { width: innerW, align: 'center', lineBreak: false });
      cy += 10;
    }
    drawTextLines(innerX, cy, innerW);
  } else {
    const cy = drawNameBlock(innerX, innerY, innerW);
    drawTextLines(innerX, cy, innerW);
  }
  doc.restore();
}

// Expand job items (with copies) into a flat label list, skipping failed
// items. Returns {labels, failedLabels}.
function expandLabels(items) {
  const labels = [];
  let failedLabels = 0;
  for (const item of items) {
    const copies = Math.max(0, Math.floor(item.copies) || 0); // exact selected count
    if (item.status === 'FAILED' || item.status === 'CANCELLED') { failedLabels += copies; continue; }
    for (let i = 0; i < copies; i++) labels.push(item);
  }
  return { labels, failedLabels };
}

// Render a job to a PDFDocument (not yet ended). Caller pipes it to the
// response / collects chunks, then awaits renderLabels() completion via
// the returned promise. Rendering is chunked with setImmediate so a
// 5000-label job does not block the event loop for its whole duration.
function createLabelPdf({ items, layout: layoutInput, mode, symbol = '', title = 'NFS Codes' }) {
  const m = normalizeMode(mode);
  const { labels, failedLabels } = expandLabels(items);
  const geo = computeLayout(layoutInput, labels.length);
  const doc = new PDFDocument({
    size: [geo.pageWidthMm * MM, geo.pageHeightMm * MM],
    margin: 0,
    autoFirstPage: false,
    info: { Title: title, Creator: 'NFS-POS Codes Center' },
  });
  const done = (async () => {
    let currentPage = -1;
    for (let i = 0; i < labels.length; i++) {
      const pos = geo.position(i);
      if (pos.page !== currentPage) {
        currentPage = pos.page;
        doc.addPage({ size: [geo.pageWidthMm * MM, geo.pageHeightMm * MM], margin: 0 });
        if (geo.layout.header) {
          doc.font('Helvetica').fontSize(9).fillColor('#333')
            .text(geo.layout.header, geo.layout.marginLeftMm * MM, Math.max(2, (geo.layout.marginTopMm - 5)) * MM, { lineBreak: false });
        }
        if (geo.layout.footer) {
          doc.font('Helvetica').fontSize(8).fillColor('#333')
            .text(`${geo.layout.footer}  ·  ${currentPage + 1}/${geo.pages}`,
              geo.layout.marginLeftMm * MM, (geo.pageHeightMm - geo.layout.marginBottomMm + 2) * MM, { lineBreak: false });
        }
      }
      drawLabel(doc, labels[i], geo.layout, m, pos.xMm, pos.yMm, symbol);
      if (i % 100 === 99) await new Promise((r) => setImmediate(r));
    }
    if (labels.length === 0) {
      doc.addPage({ size: [geo.pageWidthMm * MM, geo.pageHeightMm * MM], margin: 0 });
      doc.font('Helvetica').fontSize(11).fillColor('#333').text('No printable labels in this job.', 20, 20);
    }
    doc.end();
  })();
  return { doc, done, geo, labelCount: labels.length, failedLabels };
}

async function renderLabelPdfBuffer(opts) {
  const { doc, done, geo, labelCount, failedLabels } = createLabelPdf(opts);
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const ended = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  await Promise.all([done, ended]);
  return { buffer: Buffer.concat(chunks), geo, labelCount, failedLabels };
}

// Calibration sheet: exact-mm rulers + a 100mm reference line + label grid
// outlines so the admin can verify the printer is at 100% scale.
function createCalibrationPdf(layoutInput) {
  const geo = computeLayout(layoutInput, geo0perPage(layoutInput));
  const doc = new PDFDocument({
    size: [geo.pageWidthMm * MM, geo.pageHeightMm * MM], margin: 0, autoFirstPage: false,
    info: { Title: 'NFS Codes calibration', Creator: 'NFS-POS Codes Center' },
  });
  doc.addPage({ size: [geo.pageWidthMm * MM, geo.pageHeightMm * MM], margin: 0 });
  const { layout } = geo;
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#000')
    .text('NFS Codes — printer calibration', layout.marginLeftMm * MM, Math.max(4, (layout.marginTopMm - 7)) * MM, { lineBreak: false });
  doc.font('Helvetica').fontSize(8.5).fillColor('#333')
    .text('Print at 100% scale (no fit-to-page). The line below must measure exactly 100 mm; label outlines must match your label stock.',
      layout.marginLeftMm * MM, Math.max(16, layout.marginTopMm * MM - 8), { width: geo.usableW * MM });
  // 100mm reference line with end ticks.
  const lx = layout.marginLeftMm * MM;
  const ly = (layout.marginTopMm + 6) * MM;
  doc.lineWidth(1).strokeColor('#000').moveTo(lx, ly).lineTo(lx + 100 * MM, ly).stroke();
  for (const dx of [0, 50, 100]) doc.moveTo(lx + dx * MM, ly - 4).lineTo(lx + dx * MM, ly + 4).stroke();
  doc.font('Helvetica').fontSize(8).text('100 mm', lx + 44 * MM, ly + 6, { lineBreak: false });
  // Rulers along top and left edges, tick every 10mm.
  doc.lineWidth(0.5).strokeColor('#666');
  for (let mm = 0; mm <= geo.pageWidthMm; mm += 10) {
    doc.moveTo(mm * MM, 0).lineTo(mm * MM, (mm % 50 === 0 ? 6 : 3) * MM).stroke();
  }
  for (let mm = 0; mm <= geo.pageHeightMm; mm += 10) {
    doc.moveTo(0, mm * MM).lineTo((mm % 50 === 0 ? 6 : 3) * MM, mm * MM).stroke();
  }
  // Label grid outlines (shifted below the reference line area is not
  // attempted: outlines are at true label positions).
  doc.lineWidth(0.5).strokeColor('#999');
  for (let i = 0; i < geo.perPage; i++) {
    const pos = geo.position(i);
    doc.rect(pos.xMm * MM, pos.yMm * MM, layout.labelWidthMm * MM, layout.labelHeightMm * MM).stroke();
    doc.font('Helvetica').fontSize(7).fillColor('#666')
      .text(`${layout.labelWidthMm}×${layout.labelHeightMm}mm`, (pos.xMm + 2) * MM, (pos.yMm + 2) * MM, { lineBreak: false });
  }
  doc.font('Helvetica').fontSize(8).fillColor('#333')
    .text(`${layout.paper} ${geo.pageWidthMm.toFixed(1)}×${geo.pageHeightMm.toFixed(1)}mm · ${geo.columns}×${geo.rows} labels/page · margins T${layout.marginTopMm} B${layout.marginBottomMm} L${layout.marginLeftMm} R${layout.marginRightMm}mm · gaps ${layout.gapXMm}×${layout.gapYMm}mm`,
      layout.marginLeftMm * MM, (geo.pageHeightMm - layout.marginBottomMm + 3) * MM, { lineBreak: false });
  doc.end();
  return { doc, geo };
}
function geo0perPage(layoutInput) {
  return computeLayout(layoutInput, 1).perPage;
}

async function renderCalibrationBuffer(layoutInput) {
  const { doc, geo } = createCalibrationPdf(layoutInput);
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  await new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  return { buffer: Buffer.concat(chunks), geo };
}

module.exports = {
  MM, pdfFilename, drawBarcode, drawQr, drawLabel, expandLabels,
  createLabelPdf, renderLabelPdfBuffer, createCalibrationPdf, renderCalibrationBuffer,
};
