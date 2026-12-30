// Origin that links handed to customers and integrations point back to.
//
// PUBLIC_BASE_URL (operator-configured) always wins. Otherwise the
// request Host is used ONLY when it is a plausible address for this shop:
// localhost, a private/loopback IP (the LAN till/phone case), the
// configured FRONTEND_ORIGIN host, or a single-label LAN hostname
// (e.g. "shop-pc"). An arbitrary public Host header is refused and the
// configured frontend origin is used instead — otherwise anyone who can
// mint a signed receipt/portal link (cashier, API key) could poison it
// to point at their own server and harvest the bearer token from the
// victim's click (audit 70, Host-header trust).
const { classifyIp } = require('./ssrf');

function hostAllowed(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  const cls = classifyIp(host);
  if (cls) return cls === 'private' || cls === 'loopback';
  if (!host.includes('.')) return true; // single-label LAN hostname
  try {
    const fe = new URL(process.env.FRONTEND_ORIGIN || '');
    if (fe.hostname.toLowerCase() === host) return true;
  } catch { /* no frontend origin configured */ }
  return false;
}

const publicBaseUrl = (req) => {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL;
  const host = req.get ? req.get('host') : req.headers?.host;
  let hostname = '';
  try { hostname = new URL(`http://${host}`).hostname; } catch { /* fall through */ }
  if (host && hostAllowed(hostname)) {
    const proto = req.protocol === 'https' ? 'https' : 'http';
    return `${proto}://${host}`;
  }
  return process.env.FRONTEND_ORIGIN || 'http://localhost:1994';
};

// Safe Content-Disposition filename: invoice numbers / barcodes are
// operator- or import-controlled strings; quotes/CR/LF in them must never
// reach a response header (header injection / broken downloads, audit 70).
function safeFilename(name, fallback = 'download') {
  const clean = String(name ?? '')
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 120);
  return clean || fallback;
}

// An Error that carries the HTTP status routes answer with, plus an
// optional machine-readable `code` (e.g. EXCHANGE_VALIDITY_EXPIRED) that
// routes forward so the frontend can react without parsing the message.
const httpError = (message, status = 400, code) =>
  Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

module.exports = { publicBaseUrl, httpError, safeFilename, hostAllowed };
