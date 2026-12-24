// Server-rendered printable label page for an NFS code: a QR (encoding the
// NFS code) plus the NFS number and the product's own barcode. No external
// services; everything is generated on the fly.
const QRCode = require('qrcode');

// EAN-13 encoding (restricted "20"-"29" prefix so it isn't a real retail
// code). Returns SVG bars + digits.
const EAN_L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const EAN_G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
const EAN_R = ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
const LEFT_TABLE = ['LLLLLLLLLLLLLLLLLL','LLGLGGLLGGLLGGLLGG','LLGGLGLGLGLLGGLLGG','LLGGLLGGLLGLGLGLGG','LLGLLLLLGLLLLLGLLL','LLGLGLGLLGLGLGLGLL','LLGGLGGGLGLLGLLGGL','LLGLLLGLLGLLLGLLLG','LLGLGGLLGLLGGLLGLL','LLGLLGLLGLLGLLGLLG'];

function ean13Svg(code, { width = 240, height = 80 } = {}) {
  const digits = /^\d{13}$/.test(code) ? code : String(code || '0').replace(/\D/g, '').padEnd(13, '0').slice(0, 13);
  const first = Number(digits[0]);
  const leftBits = LEFT_TABLE[first] || LEFT_TABLE[0];
  const rightBits = digits.slice(1).split('').map((d, i) => (i % 2 === 0 ? EAN_L[Number(d)] : EAN_R[Number(d)])).join('');
  const modules = '101' + leftBits.split('').map((c) => (c === 'L' ? '0' : c)).join('') + '01010' + rightBits + '101';
  // width per module: 2 for '1', 1 for '0'
  const modW = { '1': 2, '0': 1 };
  const total = [...modules].reduce((s, m) => s + modW[m], 0);
  const scale = (width - 16) / total;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`;
  svg += `<rect width="100%" height="100%" fill="#fff"/>`;
  let cx = 8;
  for (const m of modules) {
    if (m === '1') svg += `<rect x="${cx}" y="6" width="${Math.max(1, 2 * scale)}" height="${height - 20}" fill="#000"/>`;
    cx += modW[m] * scale;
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

module.exports = { htmlLabelPage, ean13Svg, escapeHtml };
