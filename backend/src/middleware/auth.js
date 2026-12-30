const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { verifyPasswordHash } = require('../lib/password');
const { getJwtSecret } = require('../lib/secret');
const prisma = require('../lib/prisma');
const { audit } = require('../lib/audit');

const JWT_SECRET = getJwtSecret();
const TOKEN_COOKIE = 'nodedr_session';
// This is a single-till, physically-trusted device (see README) — once
// signed in, a shopkeeper shouldn't have to re-enter their password every
// shift just because 12 hours passed. A long-lived session here is the
// "same device" side of that; verifyPassword() below is the "except for
// important actions" side — sensitive routes re-check the password inline
// rather than relying on session length for protection.
// Session lifetime depends on how the cookie travels (audit 66 #5): on
// HTTPS or localhost (the shop till itself) the long 30-day "same device"
// session is fine; on plain HTTP over the LAN anyone on the network could
// sniff the cookie, so those sessions last 12 hours — one shift — and the
// login page warns about it. Localhost stays long-lived so the shop till
// is never interrupted mid-day.
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PLAIN_HTTP_TTL_MS = 12 * 60 * 60 * 1000;
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
function requestHostname(req) {
  const host = String(req?.hostname || req?.headers?.host || '').toLowerCase();
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
}
function isLocalhostRequest(req) {
  const h = requestHostname(req);
  return LOCAL_HOSTNAMES.has(h) || h.endsWith('.localhost');
}
function isPlainHttpRequest(req) {
  return !cookieSecure(req) && !isLocalhostRequest(req);
}
function sessionTtlMs(req) {
  return isPlainHttpRequest(req) ? PLAIN_HTTP_TTL_MS : TOKEN_TTL_MS;
}

function issueToken(user, req) {
  return jwt.sign({ sub: user.id, email: user.email, role: user.role, tv: user.tokenVersion ?? 0 }, JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: Math.floor(sessionTtlMs(req) / 1000),
  });
}

// Secure whenever the session actually travels over HTTPS — an explicit
// COOKIE_SECURE=true, an https FRONTEND_ORIGIN (the public URL behind
// Caddy/a VPS proxy), or this very request arriving over HTTPS
// (req.secure honours X-Forwarded-Proto under trust proxy). The old
// env-only check left HTTPS deployments on a non-Secure cookie whenever
// the operator forgot COOKIE_SECURE (audit 60, High 6). Plain-HTTP LAN
// installs keep working: no HTTPS signal, no Secure flag.
function cookieSecure(req) {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if ((process.env.FRONTEND_ORIGIN || '').startsWith('https://')) return true;
  return Boolean(req?.secure);
}

function sessionCookieOptions(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(req),
    path: '/',
  };
}

function setSessionCookie(res, token, req) {
  res.cookie(TOKEN_COOKIE, token, { ...sessionCookieOptions(req), maxAge: sessionTtlMs(req) });
}

function clearSessionCookie(res, req) {
  // Same attributes as the set cookie, or some browsers keep the original.
  res.clearCookie(TOKEN_COOKIE, sessionCookieOptions(req));
}

// Verifies the session cookie AND re-checks the user still exists and is
// active on every request, so a deactivated account is locked out
// immediately rather than staying valid until the token expires.
async function requireAuth(req, res, next) {
  const token = req.cookies?.[TOKEN_COOKIE];
  if (!token) return res.status(401).json({ error: 'Not authenticated' });

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session' });
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.active) {
    clearSessionCookie(res, req);
    return res.status(401).json({ error: 'Account not found or disabled' });
  }
  if ((payload.tv ?? 0) !== user.tokenVersion) {
    clearSessionCookie(res, req);
    return res.status(401).json({ error: 'Session ended — sign in again' });
  }

  // A franchisor is a read-only hub viewer: only the consolidated hub views
  // and their own session endpoints — never this shop's customers, bills or
  // settings, and never any write.
  if (user.role === 'franchisor') {
    const allowed = req.baseUrl === '/api/hub' || req.baseUrl === '/api/auth';
    const isRead = ['GET', 'HEAD'].includes(req.method) || req.path === '/logout';
    if (!allowed || !isRead) return res.status(403).json({ error: 'Franchisor accounts are read-only and limited to the hub views' });
  }

  req.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    permissions: user.permissions ? user.permissions.split(',').filter(Boolean) : [],
    maxDiscountPercent: user.maxDiscountPercent,
  };
  next();
}

// Non-blocking session check: returns the token payload if a valid session
// cookie is present, else null. Unlike requireAuth it never responds — for
// endpoints that serve BOTH logged-in and anonymous callers different data
// (e.g. GET /api/settings hides tax identifiers from anonymous LAN clients).
// A session counts only while its account is still active, not a franchisor
// viewer, and on the same tokenVersion — the same rules requireAuth enforces.
async function readSession(req, { allowFranchisor = false } = {}) {
  const token = req.cookies?.[TOKEN_COOKIE];
  if (!token) return null;
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.active || (!allowFranchisor && user.role === 'franchisor') || (payload.tv ?? 0) !== user.tokenVersion) return null;
  return payload;
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// Roles (SEC-001), least to most privileged:
//   franchisor — read-only hub viewer (reports only, hub routes only)
//   cashier    — sells; granular rights only as granted in User.permissions,
//                discount capped by maxDiscountPercent when set
//   manager    — runs the shop day to day: every granular right below
//                (discount/returns/reports/inventory/customers/orders/
//                purchasing), so refunds, price & stock changes, reports
//                and purchasing are theirs — but NOT admin-only powers:
//                staff accounts, shop/tax/payment settings, payment QR,
//                backend connection, API keys, Codes Center, bill cancel,
//                expense edit/delete, backup/restore, app update.
//                A manager's discount is still capped when
//                maxDiscountPercent is set (checkout enforces it for every
//                non-admin); leave it null for uncapped.
//   admin      — everything, including the powers above.
// Granular rights for non-admins (see User.permissions). Admins pass every
// check; a franchisor is read-only everywhere and so only ever passes
// 'reports'. Usage: router.post('/x', requirePerm('returns'), handler).
const PERMISSIONS = ['discount', 'returns', 'reports', 'inventory', 'customers', 'orders', 'purchasing'];
const ROLES = ['admin', 'manager', 'cashier', 'franchisor'];
// The manager matrix is fixed, not per-user editable: promoting to manager
// grants exactly these, demoting to cashier resets to the cashier defaults
// (routes/auth.js) so rights never silently survive a demotion.
const MANAGER_PERMISSIONS = [...PERMISSIONS];
const CASHIER_DEFAULT_PERMISSIONS = ['discount', 'returns', 'customers', 'orders'];
function hasPerm(user, perm) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'manager') return MANAGER_PERMISSIONS.includes(perm);
  if (user.role === 'franchisor') return perm === 'reports';
  return user.permissions.includes(perm);
}
const isManagerOrAdmin = (user) => user?.role === 'admin' || user?.role === 'manager';
function requireManagerOrAdmin(req, res, next) {
  if (!isManagerOrAdmin(req.user)) {
    return res.status(403).json({ error: 'Manager or admin access required' });
  }
  next();
}
function requirePerm(perm) {
  return (req, res, next) => {
    if (!hasPerm(req.user, perm)) return res.status(403).json({ error: `You don't have the "${perm}" permission`, code: 'PERMISSION_DENIED' });
    next();
  };
}

// Step-up re-authentication: even on a long-lived "same device" session
// (see TOKEN_TTL above), a handful of actions re-check the password inline
// — creating/editing staff logins, changing shop/tax settings, and
// issuing refunds/store credit. Callers read the plaintext password from
// wherever their own request schema puts it (usually `confirmPassword`)
// and pass it here alongside the authenticated user's id.
//
// Same failed-attempt budget as loginLimiter (10 / 15min), tracked
// in-memory per user id — none of these routes are the actual /login
// endpoint, so loginLimiter never covers them, but a valid (e.g. stolen)
// session cookie could otherwise be used to brute-force the account
// password against this check with no throttling at all. A single-process
// in-memory Map matches how this app already runs (see docker-compose.yml:
// one backend instance, no clustering) — this is not meant to survive a
// restart, only to slow down an online guessing attempt while it's happening.
const FAILED_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const FAILED_ATTEMPT_LIMIT = 10;
const failedPasswordAttempts = new Map(); // userId -> { count, resetAt }

function tooManyFailedAttempts(userId) {
  const entry = failedPasswordAttempts.get(userId);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    failedPasswordAttempts.delete(userId);
    return false;
  }
  return entry.count >= FAILED_ATTEMPT_LIMIT;
}

function recordFailedAttempt(userId) {
  const entry = failedPasswordAttempts.get(userId);
  if (!entry || Date.now() > entry.resetAt) {
    failedPasswordAttempts.set(userId, { count: 1, resetAt: Date.now() + FAILED_ATTEMPT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

async function verifyPassword(userId, password, req = null) {
  // Non-string JSON values (object/number/array confirmPassword) made
  // bcrypt.compare throw, turning a bad confirm into a 500. A missing
  // password is the normal "prompt me" first step, not a failed attempt,
  // so it is neither throttled nor audited.
  if (typeof password !== 'string' || !password) return false;
  // Failed step-ups are audited (audit 66 #4): a stolen session guessing
  // at the password leaves a trail. Never the password itself.
  const fail = (reason) => {
    if (req) audit(req, 'auth.password-confirm-failed', 'User', userId, { method: req.method, path: req.originalUrl?.split('?')[0] || req.path, reason });
    return false;
  };
  if (tooManyFailedAttempts(userId)) return fail('throttled');
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return false;
  const { ok } = await verifyPasswordHash(password, user.password);
  if (ok) {
    failedPasswordAttempts.delete(userId);
    return true;
  }
  recordFailedAttempt(userId);
  return fail('wrong-password');
}

// Express middleware wrapping verifyPassword() — must run after requireAuth
// (needs req.user) and expects the plaintext password at
// req.body.confirmPassword. Responds with a distinct `code` so the frontend
// can show a "confirm your password" prompt instead of treating this like a
// session-expired 401.
async function requirePasswordConfirm(req, res, next) {
  const ok = await verifyPassword(req.user.id, req.body?.confirmPassword, req);
  if (!ok) {
    return res.status(401).json({ error: 'Confirm your password to continue', code: 'PASSWORD_CONFIRM_REQUIRED' });
  }
  next();
}

// --- Settings unlock (1-hour step-up grace) -------------------------------
// Changing settings needs the password ONCE, then further settings changes
// within 1 hour skip the prompt automatically; after 1 hour it asks again
// (owner request 2026-12-29). The unlock is a server-issued, httpOnly,
// session-bound JWT cookie: bound to the user id + tokenVersion, so logout
// / password change (tokenVersion bump) kills it, and another user's
// session cannot ride it. "Lock now" revokes the token id server-side
// (in-memory denylist, same single-process assumption as the failed-
// attempt throttle above). High-risk non-settings actions (refunds, bill
// cancel, backup/restore, app update) still use requirePasswordConfirm
// every time — the grace covers settings only.
const SETTINGS_UNLOCK_COOKIE = 'nfs_settings_unlock';
const SETTINGS_UNLOCK_TTL_MS = 60 * 60 * 1000; // exactly 1 hour
const revokedUnlockIds = new Map(); // jti -> exp (ms), pruned on use

function pruneRevokedUnlocks(now = Date.now()) {
  for (const [jti, exp] of revokedUnlockIds) if (exp <= now) revokedUnlockIds.delete(jti);
}

function issueSettingsUnlock(user, req, res, now = Date.now()) {
  const jti = crypto.randomUUID();
  const expiresAt = now + SETTINGS_UNLOCK_TTL_MS;
  const token = jwt.sign(
    { sub: user.id, tv: user.tokenVersion ?? 0, scope: 'settings-unlock', jti },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: Math.floor(SETTINGS_UNLOCK_TTL_MS / 1000) }
  );
  res.cookie(SETTINGS_UNLOCK_COOKIE, token, {
    ...sessionCookieOptions(req),
    maxAge: SETTINGS_UNLOCK_TTL_MS,
  });
  return { expiresAt, jti };
}

function clearSettingsUnlock(req, res) {
  res.clearCookie(SETTINGS_UNLOCK_COOKIE, sessionCookieOptions(req));
}

// Returns { expiresAt, remainingSeconds } when a valid unlock cookie for
// THIS session user is present, else null. `now` is injectable for tests.
async function readSettingsUnlock(req, now = Date.now()) {
  const token = req.cookies?.[SETTINGS_UNLOCK_COOKIE];
  if (!token || !req.user) return null;
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'], clockTimestamp: Math.floor(now / 1000) });
  } catch {
    return null; // expired (>1h) or forged: ask for the password again
  }
  if (payload.scope !== 'settings-unlock' || payload.sub !== req.user.id) return null;
  pruneRevokedUnlocks(now);
  if (payload.jti && revokedUnlockIds.has(payload.jti)) return null;
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || !user.active || (payload.tv ?? 0) !== user.tokenVersion) return null;
  if (user.role !== 'admin' && user.role !== 'manager') return null;
  const expiresAt = payload.exp * 1000;
  return { expiresAt, remainingSeconds: Math.max(0, Math.floor((expiresAt - now) / 1000)), jti: payload.jti };
}

function revokeSettingsUnlock(req, res) {
  const token = req.cookies?.[SETTINGS_UNLOCK_COOKIE];
  if (token) {
    try {
      const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'], ignoreExpiration: true });
      if (payload.jti) revokedUnlockIds.set(payload.jti, (payload.exp || 0) * 1000);
    } catch { /* nothing valid to revoke */ }
  }
  clearSettingsUnlock(req, res);
}

// Settings-mutation gate: a live 1-hour unlock OR the password in this
// request (which then starts the hour). Cashiers never pass: settings
// routes are admin-gated before this, and the unlock itself is only
// issued to admin/manager. Expired/absent unlock -> 401 with a distinct
// code so the UI shows the password dialog once and retries the save.
async function requireSettingsUnlock(req, res, next) {
  if (await readSettingsUnlock(req)) return next();
  const password = req.body?.confirmPassword ?? req.get?.('x-confirm-password');
  if (typeof password === 'string' && password) {
    const ok = await verifyPassword(req.user.id, password, req);
    if (ok) {
      const user = await prisma.user.findUnique({ where: { id: req.user.id } });
      if (user && (user.role === 'admin' || user.role === 'manager')) {
        issueSettingsUnlock(user, req, res);
        audit(req, 'settings.unlock', 'User', req.user.id, { via: 'settings-save', ttlMinutes: 60 });
        return next();
      }
      return res.status(403).json({ error: 'Only admin or manager can change settings', code: 'SETTINGS_UNLOCK_FORBIDDEN' });
    }
    return res.status(401).json({ error: 'Wrong password — settings not saved', code: 'PASSWORD_CONFIRM_REQUIRED' });
  }
  return res.status(401).json({
    error: 'Enter your password to change settings (valid for 1 hour)',
    code: 'SETTINGS_UNLOCK_REQUIRED',
  });
}

module.exports = {
  issueToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  requireAdmin,
  requireManagerOrAdmin,
  isManagerOrAdmin,
  requirePerm,
  hasPerm,
  PERMISSIONS,
  ROLES,
  MANAGER_PERMISSIONS,
  CASHIER_DEFAULT_PERMISSIONS,
  requirePasswordConfirm,
  requireSettingsUnlock,
  issueSettingsUnlock,
  readSettingsUnlock,
  revokeSettingsUnlock,
  clearSettingsUnlock,
  SETTINGS_UNLOCK_COOKIE,
  SETTINGS_UNLOCK_TTL_MS,
  verifyPassword,
  readSession,
  cookieSecure,
  sessionTtlMs,
  isPlainHttpRequest,
  isLocalhostRequest,
  TOKEN_TTL_MS,
  PLAIN_HTTP_TTL_MS,
  TOKEN_COOKIE,
};
