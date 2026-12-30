const express = require('express');
const { hashPassword, verifyPasswordHash } = require('../lib/password');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const {
  issueToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  requireAdmin,
  requireSettingsUnlock,
  clearSettingsUnlock,
  verifyPassword,
  readSession,
  PERMISSIONS,
  ROLES,
  MANAGER_PERMISSIONS,
  CASHIER_DEFAULT_PERMISSIONS,
} = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { logSetupTokenOnce, hasValidSetupToken, consumeSetupToken } = require('../lib/setupToken');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' },
});

// A second login limit keyed by the account being tried, so rotating or
// spoofing the client address does not give unlimited password guesses. Only
// failed attempts count, so signing in correctly never uses it up.
const loginAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `login:${String(req.body?.email ?? '').trim().toLowerCase().slice(0, 200)}`,
  validate: { keyGeneratorIpFallback: false },
  message: { error: 'Too many login attempts. Try again later.' },
});

// First-boot registration is unauthenticated until the admin exists;
// rate-limit it so a LAN attacker cannot hammer the setup window.
const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many setup attempts. Try again later.' },
});

const registerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

const publicUser = (u) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  active: u.active,
  permissions: u.permissions ? u.permissions.split(',').filter(Boolean) : [],
  maxDiscountPercent: u.maxDiscountPercent,
});

// GET /api/auth/status — used by the frontend to decide onboarding vs login vs app
router.get('/status', async (req, res) => {
  const adminCount = await prisma.user.count();
  // Fresh install: make sure the owner can find the setup token in the
  // server log (it is also in the data folder) before onboarding starts.
  if (adminCount === 0) logSetupTokenOnce();
  res.json({ onboarded: adminCount > 0, setupTokenRequired: adminCount === 0 });
});

// POST /api/auth/register — only allowed once, during onboarding Step 1
// (creates the admin). Requires the first-boot setup token printed in the
// server log / stored in the data folder (lib/setupToken.js), so a fresh
// install reachable from an untrusted network cannot be claimed by whoever
// finds it first. A localhost check would not work here: LAN browsers reach
// the backend through the frontend proxy, so every caller looks local.
router.post('/register', registerLimiter, async (req, res) => {
  if ((await prisma.user.count()) > 0) {
    return res.status(403).json({ error: 'An admin account already exists' });
  }
  if (!hasValidSetupToken(req)) {
    logSetupTokenOnce();
    return res.status(403).json({
      error: 'A valid setup token is required. Find it in the server log or in setup-token.txt in the data folder.',
      code: 'SETUP_TOKEN_REQUIRED',
    });
  }
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const { name, email, password } = parsed.data;

  // Hash BEFORE the transaction, then count+create inside it: checking the
  // count, awaiting bcrypt, and only then creating let concurrent first-boot
  // requests each pass the "no users yet" check and all become admins
  // (verified: 5 parallel registers created 5 admin accounts).
  const passwordHash = await hashPassword(password);
  const user = await prisma.$transaction(async (tx) => {
    if ((await tx.user.count()) > 0) return null;
    return tx.user.create({ data: { name, email, password: passwordHash, role: 'admin' } });
  });
  if (!user) {
    return res.status(403).json({ error: 'An admin account already exists' });
  }

  consumeSetupToken();
  const token = issueToken(user, req);
  setSessionCookie(res, token, req);
  res.status(201).json(publicUser(user));
});

router.post('/login', loginAccountLimiter, loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input' });
  }
  const { email, password } = parsed.data;

  const user = await prisma.user.findUnique({ where: { email } });
  const genericError = { error: 'Invalid email or password' };
  // Always run a hash comparison to keep response timing uniform whether or
  // not the account exists, and never reveal which of the two was wrong.
  const hash = user?.password || '$2a$12$0000000000000000000000000000000000000000000000000000';
  const { ok, legacy } = await verifyPasswordHash(password, hash);
  if (!user || !user.active || !ok) {
    audit({ user: user ? { id: user.id, name: user.name, role: user.role } : null, ip: req.ip }, 'auth.login-failed', 'User', user?.id, { email });
    return res.status(401).json(genericError);
  }
  audit({ user, ip: req.ip }, 'auth.login', 'User', user.id);
  // Transparent migration to the digest hash scheme (audit 70): a legacy
  // bcrypt hash truncates at 72 bytes; replace it now that the password
  // has been proven. Best effort — never block a valid login on it.
  if (legacy) {
    hashPassword(password)
      .then((passwordHash) => prisma.user.update({ where: { id: user.id }, data: { password: passwordHash } }))
      .catch(() => {});
  }

  const token = issueToken(user, req);
  setSessionCookie(res, token, req);
  res.json(publicUser(user));
});

// Logout revokes the token server-side (tokenVersion bump), not just the
// cookie in this browser: a copied/stolen cookie stops working too. The
// bump ends every session for that account, on every device — signing back
// in is one password away, and that is the safe side to err on.
router.post('/logout', async (req, res) => {
  // allowFranchisor: logout must revoke a franchisor token too — readSession
  // normally hides franchisors, which left their copied cookie alive (audit 70).
  const session = await readSession(req, { allowFranchisor: true });
  if (session) {
    await prisma.user.update({
      where: { id: session.sub },
      data: { tokenVersion: { increment: 1 } },
    }).catch(() => {});
    audit({ user: { id: session.sub, role: session.role }, ip: req.ip }, 'auth.logout', 'User', session.sub);
  }
  clearSessionCookie(res, req);
  clearSettingsUnlock(req, res); // settings grace ends with the session
  res.status(204).end();
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  res.json(publicUser(user));
});

// POST /api/auth/change-password — any logged-in user changes their own password
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(200),
});
router.post('/change-password', requireAuth, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }
  const ok = await verifyPassword(req.user.id, parsed.data.currentPassword, req);
  if (!ok) return res.status(401).json({ error: 'Current password is incorrect' });

  const passwordHash = await hashPassword(parsed.data.newPassword);
  // Every other session for this account ends; this one continues on a fresh token.
  const user = await prisma.user.update({ where: { id: req.user.id }, data: { password: passwordHash, tokenVersion: { increment: 1 } } });
  setSessionCookie(res, issueToken(user, req), req);
  audit(req, 'auth.password-change', 'User', req.user.id);
  res.status(204).end();
});

// --- Staff user management (admin only) ------------------------------------

router.get('/users', requireAuth, requireAdmin, async (req, res) => {
  const users = await prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
  res.json(users.map(publicUser));
});

const createUserSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
  role: z.enum(ROLES).default('cashier'),
  permissions: z.array(z.enum(PERMISSIONS)).default(CASHIER_DEFAULT_PERMISSIONS),
  maxDiscountPercent: z.number().min(0).max(100).nullable().optional(),
});
router.post('/users', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const exists = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (exists) return res.status(409).json({ error: 'A user with that email already exists' });

  const passwordHash = await hashPassword(parsed.data.password);
  // Manager matrix is fixed (SEC-001): ignore any per-user permission list.
  const permissions = parsed.data.role === 'manager' ? MANAGER_PERMISSIONS : parsed.data.permissions;
  const user = await prisma.user.create({
    data: { ...parsed.data, permissions: permissions.join(','), password: passwordHash },
  });
  audit(req, 'user.create', 'User', user.id, { email: user.email, role: user.role });
  res.status(201).json(publicUser(user));
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  role: z.enum(ROLES).optional(),
  permissions: z.array(z.enum(PERMISSIONS)).optional(),
  maxDiscountPercent: z.number().min(0).max(100).nullable().optional(),
  active: z.boolean().optional(),
  password: z.string().min(8).max(200).optional(),
});
router.put('/users/:id', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid user id' });

  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }

  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) return res.status(404).json({ error: 'User not found' });


  const data = { ...parsed.data };
  if (data.password) {
    data.password = await hashPassword(data.password);
    data.tokenVersion = { increment: 1 };
  }
  if (data.permissions) data.permissions = data.permissions.join(',');
  // Manager matrix is fixed; demoting a manager to cashier without an
  // explicit permission list resets to cashier defaults so the wider
  // manager rights never silently survive the demotion (SEC-001).
  const nextRole = data.role || target.role;
  if (nextRole === 'manager') data.permissions = MANAGER_PERMISSIONS.join(',');
  else if (target.role === 'manager' && nextRole === 'cashier' && !parsed.data.permissions) {
    data.permissions = CASHIER_DEFAULT_PERMISSIONS.join(',');
  }
  // Disabling an account ends its sessions for good, so re-enabling it later
  // does not bring old cookies back to life. A role change does NOT end
  // the session: requireAuth reloads role/permissions from the DB on
  // every request, and every settings-unlock route is also admin/manager
  // gated, so a demoted user's old cookie/unlock grants nothing extra —
  // while forcing re-login mid-shift would break the till (audit 70
  // recheck: area4 flow depends on session continuity after demotion).
  if (data.active === false) data.tokenVersion = { increment: 1 };

  // Last-admin guard INSIDE the transaction (audit 70): the old
  // count-then-update let two admins demote/disable each other in
  // parallel and leave zero active admins.
  let updated;
  try {
    updated = await prisma.$transaction(async (tx) => {
      const fresh = await tx.user.findUnique({ where: { id } });
      if (!fresh) return null;
      const demoting = fresh.role === 'admin' && ((data.role && data.role !== 'admin') || data.active === false);
      if (demoting) {
        const adminCount = await tx.user.count({ where: { role: 'admin', active: true } });
        if (adminCount <= 1) {
          throw Object.assign(new Error('Cannot demote or disable the last active admin'), { status: 400 });
        }
      }
      return tx.user.update({ where: { id }, data });
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
  if (!updated) return res.status(404).json({ error: 'User not found' });
  audit(req, 'user.update', 'User', updated.id, {
    email: updated.email,
    roleFrom: target.role,
    roleTo: updated.role,
    active: updated.active,
    passwordReset: Boolean(parsed.data.password),
  });
  res.json(publicUser(updated));
});

module.exports = router;
