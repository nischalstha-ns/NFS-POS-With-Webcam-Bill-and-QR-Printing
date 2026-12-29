// CSRF defense for cookie-authenticated mutations: Origin check.
//
// The session cookie is SameSite=Lax, which already stops classic
// cross-site POST form CSRF in modern browsers; this is the second layer
// (and covers same-site-but-cross-origin, e.g. another app on a subdomain
// or a different port on the shop LAN).
//
// Rule: a state-changing request that carries an Origin header must have
// that Origin match the address the request arrived on (Host /
// X-Forwarded-Host — the browser talks to the Next.js origin, which
// proxies /api here) or the configured FRONTEND_ORIGIN. Browsers always
// send Origin on fetch/XHR/form mutations and cannot forge it, Host or
// X-Forwarded-Host from a cross-site page, so a mismatch is a cross-site
// attempt. Requests with NO Origin (curl, integrations, server-to-server)
// are not browser CSRF and pass — they still need the session cookie /
// API key. Sec-Fetch-Site: cross-site is likewise refused outright.
//
// Exempt: safe methods; bearer/API-key surfaces (/api/external, /mcp,
// signed webhooks, hub ingest) where auth is a header/signature a
// cross-site page cannot attach, not the ambient cookie.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const EXEMPT_PREFIXES = ['/api/webhooks/', '/api/external', '/api/hub/ingest', '/mcp'];

function originHost(origin) {
  try {
    const u = new URL(origin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.host.toLowerCase();
  } catch {
    return null;
  }
}

// headers: Node-style lowercase header map. Returns true when the Origin
// (if any) is acceptable for a browser request to this service.
function originAllowed(headers, frontendOrigin) {
  const origin = headers.origin;
  if (!origin) return true; // non-browser client; no ambient-cookie CSRF vector
  const host = originHost(origin);
  if (!host) return false; // Origin: null / garbage from a browser = refuse
  const candidates = [headers.host, String(headers['x-forwarded-host'] || '').split(',')[0].trim()]
    .filter(Boolean)
    .map((h) => h.toLowerCase());
  if (frontendOrigin) {
    const fh = originHost(frontendOrigin);
    if (fh) candidates.push(fh);
  }
  return candidates.includes(host);
}

function csrfProtection({ frontendOrigin } = {}) {
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const path = req.path || req.url || '';
    if (EXEMPT_PREFIXES.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`))) return next();
    // Header-authenticated requests are not ambient-cookie requests; a
    // cross-site page cannot set Authorization without a CORS preflight
    // this server never approves for foreign origins.
    if (req.headers.authorization) return next();
    if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site' || !originAllowed(req.headers, frontendOrigin)) {
      return res.status(403).json({ error: 'Cross-site request blocked', code: 'CSRF_BLOCKED' });
    }
    return next();
  };
}

module.exports = { csrfProtection, originAllowed };
