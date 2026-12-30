const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { DATA_DIR } = require('./dataDir');

const SECRET_PATH = path.join(DATA_DIR, '.jwt-secret');

// A short/empty secret is worse than none: anyone who guesses it can forge
// admin sessions and decrypt every stored third-party credential
// (lib/secretBox derives its key from this). Fail closed with a clear
// message instead of running on a guessable secret (audit 70). Generated
// secrets are 96 hex chars; 32 is the floor for an operator-supplied one.
const MIN_SECRET_LENGTH = 32;

function assertStrong(secret, source) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `${source} is too short (minimum ${MIN_SECRET_LENGTH} characters). ` +
      'Refusing to start with a guessable session secret — set a long random JWT_SECRET ' +
      'or remove the weak value so a strong one is generated. Note: changing the secret ' +
      'signs everyone out and makes previously stored encrypted credentials unreadable.'
    );
  }
  return secret;
}

function getJwtSecret() {
  if (process.env.JWT_SECRET) return assertStrong(process.env.JWT_SECRET, 'JWT_SECRET');

  try {
    const existing = fs.readFileSync(SECRET_PATH, 'utf8').trim();
    // Tighten permissions on a file created by an older version / copied
    // in with loose modes; best effort (Windows ignores POSIX modes).
    try { fs.chmodSync(SECRET_PATH, 0o600); } catch { /* best effort */ }
    return assertStrong(existing, SECRET_PATH);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  const secret = crypto.randomBytes(48).toString('hex');
  fs.mkdirSync(path.dirname(SECRET_PATH), { recursive: true });
  try {
    // 'wx': never truncate a secret another process just created — two
    // first-boot processes racing used to leave the loser signing tokens
    // with a secret that was no longer on disk.
    fs.writeFileSync(SECRET_PATH, secret, { mode: 0o600, flag: 'wx' });
    return secret;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    return assertStrong(fs.readFileSync(SECRET_PATH, 'utf8').trim(), SECRET_PATH);
  }
}

module.exports = { getJwtSecret };
