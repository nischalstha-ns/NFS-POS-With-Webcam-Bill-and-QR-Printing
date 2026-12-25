// Merchant payment QR images (eSewa / FonePay / bank QR) uploaded by the
// admin in Settings > Payments. Same storage pattern as product images and
// signatures: files under data/payment-qr/, DB holds only the file name,
// bytes checked by magic number (PNG/JPEG/WebP), size-capped, stored under
// a content-hash name so a caller can never choose the path or store a
// non-image. These QRs are public merchant codes, not secrets.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { httpError } = require('./http');
const DIR = path.join(require('./dataDir').DATA_DIR, 'payment-qr');
const MAX_BYTES = 800 * 1024;
const NAME_RE = /^[a-f0-9]{32}\.(png|jpg|webp)$/;

function sniff(buf) {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function savePaymentQr(input) {
  if (typeof input !== 'string' || input.length === 0) throw httpError('QR image required', 400);
  const b64 = input.replace(/^data:image\/(png|jpe?g|webp);base64,/i, '');
  if (b64.length > MAX_BYTES * 1.4) throw httpError('QR image too large (max 800 KB)', 413);
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0 || buf.length > MAX_BYTES) throw httpError('QR image too large (max 800 KB)', 413);
  const ext = sniff(buf);
  if (!ext) throw httpError('QR image must be a PNG, JPEG or WebP file', 400);
  const name = `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32)}.${ext}`;
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf, { mode: 0o600 });
  return name;
}

// Returns the image bytes for a stored name, or null. The name pattern check
// makes path traversal impossible even if a bad value ever reached the DB.
function readPaymentQr(name) {
  if (!name || !NAME_RE.test(name)) return null;
  try {
    return fs.readFileSync(path.join(DIR, name));
  } catch {
    return null;
  }
}

module.exports = { savePaymentQr, readPaymentQr, NAME_RE };
