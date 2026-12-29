// Customer / supplier photos: files under data/entity-images/, DB holds only
// the content-hash file name (Customer.imageFile / Supplier.imageFile), same
// safety rules as product photos — magic-number sniffing, size cap, caller
// never chooses a path.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { httpError } = require('./http');
const DIR = path.join(require('./dataDir').DATA_DIR, 'entity-images');
const MAX_BYTES = 800 * 1024;
const NAME_RE = /^[a-f0-9]{32}\.(png|jpg|webp)$/;

function sniff(buf) {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// input: data URL (camera capture / file picker, compressed client-side).
// Returns stored file name; throws {status} on bad/oversize input.
function saveEntityImage(input) {
  if (typeof input !== 'string' || input.length === 0) throw httpError('Photo required', 400);
  const b64 = input.replace(/^data:image\/(png|jpe?g|webp);base64,/i, '');
  if (b64.length > MAX_BYTES * 1.4) throw httpError('Photo too large (max 800 KB)', 413);
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0 || buf.length > MAX_BYTES) throw httpError('Photo too large (max 800 KB)', 413);
  const ext = sniff(buf);
  if (!ext) throw httpError('Photo must be a PNG, JPEG or WebP image', 400);
  const name = `${crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32)}.${ext}`;
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf, { mode: 0o600 });
  return name;
}

function readEntityImage(name) {
  if (!name || !NAME_RE.test(name)) return null;
  try {
    return fs.readFileSync(path.join(DIR, name));
  } catch {
    return null;
  }
}

// Shared GET handler for /customers/image/:name and /purchasing/suppliers/image/:name.
function serveEntityImage(req, res) {
  const buf = NAME_RE.test(req.params.name) ? readEntityImage(req.params.name) : null;
  if (!buf) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(req.params.name.endsWith('.png') ? 'image/png' : req.params.name.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
  res.send(buf);
}

module.exports = { saveEntityImage, readEntityImage, serveEntityImage, NAME_RE, MAX_BYTES };
