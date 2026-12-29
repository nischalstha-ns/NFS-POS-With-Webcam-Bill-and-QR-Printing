// Append-only audit trail for sensitive actions (SEC-003).
//
// Two ways in:
//  1. recordAudit() called explicitly by a route that knows the entity
//     (user created, refund issued, bill cancelled, backup taken...).
//  2. auditMutations() middleware mounted in server.js in front of routers
//     owned by other areas (products/inventory price & stock changes,
//     settings, customers, expenses...) so those writes are still
//     attributable without editing every handler. It records only
//     method/path/status — never the request body.
//
// Writes are best-effort: a failed audit insert is logged and swallowed,
// never allowed to fail the sale/action it describes. Detail objects are
// sanitized (secret-ish keys dropped) and truncated before storage.
const prisma = require('./prisma');

const SECRET_KEY = /pass|secret|token|key|credential|authorization|cookie/i;
const MAX_DETAIL = 1000;

function sanitizeDetail(detail) {
  if (detail == null) return null;
  let clean = detail;
  if (typeof detail === 'object') {
    clean = {};
    for (const [k, v] of Object.entries(detail)) {
      if (SECRET_KEY.test(k)) continue;
      clean[k] = typeof v === 'string' ? v.slice(0, 200) : v;
    }
  }
  const json = typeof clean === 'string' ? clean : JSON.stringify(clean);
  return json.length > MAX_DETAIL ? `${json.slice(0, MAX_DETAIL)}…` : json;
}

async function recordAudit({ user, action, entity = null, entityId = null, detail = null, ip = null }) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: user?.id ?? null,
        userName: user?.name ?? user?.email ?? null,
        userRole: user?.role ?? null,
        action: String(action).slice(0, 80),
        entity: entity ? String(entity).slice(0, 60) : null,
        entityId: entityId != null ? String(entityId).slice(0, 60) : null,
        detail: sanitizeDetail(detail),
        ip: ip ? String(ip).slice(0, 64) : null,
      },
    });
  } catch (err) {
    console.error('audit log write failed', err.message);
  }
}

// Fire-and-forget variant for request handlers (does not delay the reply).
const audit = (req, action, entity, entityId, detail) =>
  void recordAudit({ user: req?.user, action, entity, entityId, detail, ip: req?.ip });

// Which mutating routes are sensitive enough to attribute centrally, and
// what to call them. Path is the full /api/... path. GETs are never logged
// (reads are not sensitive actions; logging them would drown the trail).
const MUTATION_RULES = [
  [/^\/api\/products\/import/, 'product.import', 'Product'],
  [/^\/api\/products\/bulk/, 'product.bulk-edit', 'Product'],
  [/^\/api\/products(\/\d+)?$/, null, 'Product'], // action from method below
  [/^\/api\/settings/, 'settings.update', 'ShopSettings'],
  [/^\/api\/customers\/\d+\/(settle-due|udharo-payment)/, 'customer.due-payment', 'Customer'],
  [/^\/api\/customers(\/\d+)?$/, null, 'Customer'],
  [/^\/api\/expenses(\/\d+)?$/, null, 'Expense'],
  [/^\/api\/purchasing/, 'purchasing.change', 'Purchase'],
  [/^\/api\/api-keys/, 'api-key.change', 'ApiKey'],
  [/^\/api\/sync/, 'sync.config', 'ShopSettings'],
  [/^\/api\/payments\/(fx|terminal-config)/, 'payments.config', 'ShopSettings'],
  [/^\/api\/shifts\/(open|close|movement)/, 'shift.change', 'Shift'],
];
const METHOD_ACTION = { POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete' };

function classifyMutation(method, path) {
  if (!METHOD_ACTION[method]) return null;
  for (const [re, action, entity] of MUTATION_RULES) {
    if (re.test(path)) {
      const idMatch = path.match(/\/(\d+)(?:\/|$)/);
      return { action: action || `${entity.toLowerCase()}.${METHOD_ACTION[method]}`, entity, entityId: idMatch ? idMatch[1] : null };
    }
  }
  return null;
}

// Mounted before the routers; requireAuth runs inside each router, so
// req.user is only known by response time — read it then. Anonymous or
// failed (4xx/5xx) attempts are not recorded here; login failures are
// recorded explicitly in routes/auth.js.
function auditMutations(req, res, next) {
  const hit = classifyMutation(req.method, req.path);
  if (!hit) return next();
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.user) return;
    void recordAudit({ user: req.user, ...hit, detail: { method: req.method, path: req.path, status: res.statusCode }, ip: req.ip });
  });
  next();
}

async function listAudit({ action, userId, from, to, limit = 100, offset = 0 } = {}) {
  const where = {};
  if (action) where.action = { startsWith: String(action).slice(0, 80) };
  if (Number.isInteger(Number(userId)) && userId != null && userId !== '') where.userId = Number(userId);
  const range = {};
  if (from && !Number.isNaN(Date.parse(from))) range.gte = new Date(from);
  if (to && !Number.isNaN(Date.parse(to))) range.lte = new Date(to);
  if (Object.keys(range).length) where.createdAt = range;
  const take = Math.min(500, Math.max(1, Math.floor(Number(limit) || 100)));
  const skip = Math.max(0, Math.floor(Number(offset) || 0));
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { id: 'desc' }, take, skip }),
    prisma.auditLog.count({ where }),
  ]);
  return {
    total,
    entries: rows.map((r) => ({ ...r, detail: r.detail ? safeParse(r.detail) : null })),
  };
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return s; }
}

module.exports = { recordAudit, audit, auditMutations, classifyMutation, listAudit, sanitizeDetail };
