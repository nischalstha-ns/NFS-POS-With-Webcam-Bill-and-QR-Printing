// Server-rendered printable label page for an NFS code: a QR (encoding the
// NFS code) plus the NFS number and the product's own barcode. No external
// services; everything is generated on the fly.
const QRCode = require('qrcode');

// EAN-13 encoding per ISO/IEC 15420. The first digit selects the L/G parity
// pattern for the six left digits; the six right digits always use R.
// A check digit is computed over the first 12 digits, so any input is
// normalised to a scannable 13-digit code (a wrong supplied check digit is
// corrected rather than printed).
const EAN_L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const EAN_G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const EAN_R = ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
const LEFT_PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];

function ean13CheckDigit(twelve) {
  const d = String(twelve).replace(/\D/g, '').padStart(12, '0').slice(-12);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}

// Normalise any input (barcode, NFS number, partial digits) to 13 digits
// with a valid check digit.
function normalizeEan13(code) {
  const digits = String(code ?? '').replace(/\D/g, '');
  const twelve = digits.slice(0, 12).padStart(12, '0');
  return twelve + ean13CheckDigit(twelve);
}

// 95-module bit string: guard 101, left 6x7, centre 01010, right 6x7, guard 101.
function encodeEan13(code) {
  const digits = normalizeEan13(code);
  const parity = LEFT_PARITY[Number(digits[0])];
  let bits = '101';
  for (let i = 0; i < 6; i++) {
    const d = Number(digits[1 + i]);
    bits += parity[i] === 'L' ? EAN_L[d] : EAN_G[d];
  }
  bits += '01010';
  for (let i = 0; i < 6; i++) bits += EAN_R[Number(digits[7 + i])];
  bits += '101';
  return bits;
}

function ean13Svg(code, { width = 240, height = 80 } = {}) {
  const digits = normalizeEan13(code);
  const modules = encodeEan13(digits);
  const quiet = 8;
  const moduleW = (width - quiet * 2) / modules.length;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  svg += `<rect width="100%" height="100%" fill="#fff"/>`;
  // Merge runs of 1s into single bars so edges stay crisp when printed.
  let runStart = null;
  for (let i = 0; i <= modules.length; i++) {
    if (modules[i] === '1' && runStart === null) runStart = i;
    if (modules[i] !== '1' && runStart !== null) {
      const x = (quiet + runStart * moduleW).toFixed(2);
      const w = ((i - runStart) * moduleW).toFixed(2);
      svg += `<rect x="${x}" y="6" width="${w}" height="${height - 20}" fill="#000"/>`;
      runStart = null;
    }
  }
  svg += `<text x="${width / 2}" y="${height - 6}" font-family="monospace" font-size="16" text-anchor="middle" fill="#000">${digits}</text>`;
  svg += `</svg>`;
  return svg;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function htmlLabelPage({ nfsCode, barcode, name, symbol = '' }) {
  const qrDataUrl = await QRCode.toDataURL(String(nfsCode), { margin: 1, width: 220, errorCorrectionLevel: 'M' });
  const barcodeSvg = ean13Svg(barcode || nfsCode);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>NFS label — ${escapeHtml(nfsCode)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 16px; color: #111; }
  .label { width: 240px; border: 1px dashed #888; padding: 10px; text-align: center; margin: 0 auto; }
  .nfs { font-size: 20px; font-weight: 700; letter-spacing: 1px; margin: 8px 0 4px; }
  .name { font-size: 11px; margin: 6px 0 8px; word-break: break-word; }
  img.qr { width: 120px; height: 120px; }
  .barcode { margin-top: 6px; }
  .actions { text-align: center; margin-bottom: 12px; }
  @media print { .actions { display: none; } body { padding: 0; } .label { border: none; } }
</style>
</head>
<body>
<div class="actions">
  <button onclick="window.print()">Print</button>
  <button onclick="window.print();window.close();">Print &amp; close</button>
</div>
<div class="label">
  <img class="qr" alt="QR code for ${escapeHtml(nfsCode)}" src="${qrDataUrl}">
  <div class="nfs">${escapeHtml(nfsCode)}</div>
  <div class="name">${escapeHtml(name)}</div>
  <div class="barcode">${barcodeSvg}</div>
  <div style="font-size:9px;margin-top:4px">Barcode: ${escapeHtml(barcode ?? '—')}</div>
</div>
</body>
</html>`;
}

module.exports = { htmlLabelPage, ean13Svg, escapeHtml, ean13CheckDigit, normalizeEan13, encodeEan13 };
