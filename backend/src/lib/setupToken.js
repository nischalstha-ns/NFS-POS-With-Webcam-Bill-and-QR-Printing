const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./dataDir');

// First-boot setup token (audit 60, Critical): a fresh install exposed to a
// LAN/public network before onboarding must not let the first caller claim
// the admin account. Creating the first admin (POST /api/auth/register) and
// creating shop settings without an admin session (POST /api/settings)
// require this token, which only someone with access to the server itself
// can read:
//   - printed once per process to the server log when onboarding is pending
//     (docker logs / launcher console), and
//   - stored in <data folder>/setup-token.txt (mode 0600) until consumed.
// NFS_SETUP_TOKEN in the environment overrides the file (e.g. an installer
// that generates one); remove it from the environment after onboarding —
// an env token cannot be deleted by the server once used.
const TOKEN_FILE = path.join(DATA_DIR, 'setup-token.txt');
let cached = null;
let logged = false;

const MIN_TOKEN_LENGTH = 16; // generated tokens are 24 chars (144-bit)

function ensureSetupToken() {
  const fromEnv = (process.env.NFS_SETUP_TOKEN || '').trim();
  if (fromEnv) {
    // A short installer-supplied token would be guessable during the
    // first-boot window it exists to protect (audit 70).
    if (fromEnv.length < MIN_TOKEN_LENGTH) {
      throw new Error(`NFS_SETUP_TOKEN is too short (minimum ${MIN_TOKEN_LENGTH} characters)`);
    }
    return fromEnv;
  }
  if (cached) return cached;
  try {
    const existing = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (existing && existing.length >= MIN_TOKEN_LENGTH) {
      cached = existing;
      return cached;
    }
  } catch { /* not generated yet */ }
  cached = crypto.randomBytes(18).toString('base64url');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(TOKEN_FILE, `${cached}\n`, { mode: 0o600 });
    try { fs.chmodSync(TOKEN_FILE, 0o600); } catch { /* best effort */ }
  } catch (err) {
    // The log line below is then the only copy — still better than no gate.
    console.error(`Could not write setup token file ${TOKEN_FILE}: ${err.message}`);
  }
  return cached;
}

// Called while onboarding is pending so the owner can find the token in the
// server log without hunting through the data folder.
function logSetupTokenOnce() {
  if (logged) return;
  logged = true;
  const token = ensureSetupToken();
  console.log(
    '\n[NFS-POS] First-time setup: enter this setup token on the onboarding screen\n' +
    `[NFS-POS]   setup token: ${token}\n` +
    `[NFS-POS] (also in ${TOKEN_FILE}; it stops working once the admin account exists)\n`
  );
}

function verifySetupToken(candidate) {
  if (typeof candidate !== 'string' || !candidate.trim()) return false;
  const expected = ensureSetupToken();
  // Hash both sides so timingSafeEqual always sees equal-length buffers.
  const a = crypto.createHash('sha256').update(candidate.trim()).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// The token may arrive as a JSON field (onboarding form) or a header
// (scripts/installers).
function setupTokenFromRequest(req) {
  return req.body?.setupToken ?? req.headers?.['x-setup-token'];
}

function hasValidSetupToken(req) {
  return verifySetupToken(setupTokenFromRequest(req));
}

// After the admin exists the file copy is dead weight and a leak risk.
function consumeSetupToken() {
  cached = null;
  if ((process.env.NFS_SETUP_TOKEN || '').trim()) return;
  try { fs.unlinkSync(TOKEN_FILE); } catch { /* already gone */ }
}

module.exports = { ensureSetupToken, logSetupTokenOnce, verifySetupToken, hasValidSetupToken, consumeSetupToken, TOKEN_FILE };
