// Password hashing (audit 70). bcrypt silently truncates input at 72
// BYTES, so two different long passwords sharing a 72-byte prefix used to
// verify as the same password. New hashes bcrypt a SHA-256 digest of the
// password (base64, 44 chars — safely under the limit, full entropy of
// any length preserved). Legacy hashes (plain bcrypt of the password)
// still verify, and callers re-hash on successful login so accounts
// migrate transparently; a legacy hash can never be distinguished from a
// new one by looking at it, so verification tries the digest form first,
// then the legacy form.
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const digest = (password) => crypto.createHash('sha256').update(String(password), 'utf8').digest('base64');

async function hashPassword(password) {
  return bcrypt.hash(digest(password), 12);
}

// -> { ok, legacy } — legacy=true means the stored hash predates the
// digest scheme and should be replaced with hashPassword() output.
async function verifyPasswordHash(password, storedHash) {
  if (typeof password !== 'string' || !password || typeof storedHash !== 'string' || !storedHash) {
    return { ok: false, legacy: false };
  }
  try {
    if (await bcrypt.compare(digest(password), storedHash)) return { ok: true, legacy: false };
  } catch { /* malformed stored hash: fall through to legacy attempt */ }
  try {
    if (await bcrypt.compare(password, storedHash)) return { ok: true, legacy: true };
  } catch { /* malformed stored hash */ }
  return { ok: false, legacy: false };
}

module.exports = { hashPassword, verifyPasswordHash };
