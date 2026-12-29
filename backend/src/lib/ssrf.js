// SSRF guard for every server-side fetch of an admin/integration-supplied URL
// (webhooks, WooCommerce, print bridge, sync hub, backend-connection probe).
//
// Two layers, because checking the hostname string alone is not enough:
//   1. Literal check — scheme, embedded credentials, metadata hostnames and
//      IP literals (v4 AND v6, incl. ::ffff:a.b.c.d mapped forms) are
//      classified and refused per policy.
//   2. Resolution pinning — the hostname is resolved here, EVERY returned
//      address must pass the same policy, and the TCP connection is then
//      made to one of those validated addresses (TLS SNI / certificate
//      name still the original hostname). A DNS answer that changes between
//      "check" and "connect" (rebinding) therefore cannot redirect the
//      request to a private/metadata address.
//
// Policies: public integrations (webhooks, Woo) must be https + public;
// shop-LAN services (print bridge, sync hub, custom backend) may be
// private/loopback, but metadata, link-local, multicast and reserved
// addresses are refused under every policy — no legitimate shop service
// lives there.
//
// Redirects are NOT followed unless the caller opts in (maxRedirects > 0):
// credentialed API calls treat a 3xx as an error instead of silently
// re-sending Authorization/token headers to wherever Location points.
// When redirects are followed, each hop is re-validated + re-pinned,
// https->http downgrades are refused, and credential headers are stripped
// on a cross-origin hop. Response bodies are buffered with a hard cap.
const http = require('http');
const https = require('https');
const dns = require('dns');

const METADATA_HOSTS = new Set(['metadata', 'metadata.google.internal']);
const METADATA_IPS = new Set(['169.254.169.254', '169.254.170.2', '100.100.100.200', 'fd00:ec2::254']);
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key', 'apikey', 'x-bridge-token'];

function ssrfError(message) {
  return Object.assign(new Error(message), { code: 'SSRF_BLOCKED' });
}

function parseIPv4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n <= 255) ? parts : null;
}

// -> array of 8 16-bit groups, or null. Handles :: compression, an embedded
// dotted-quad tail and a %zone suffix.
function parseIPv6(s) {
  let str = String(s).toLowerCase().split('%')[0];
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(str);
  if (v4) {
    const p = parseIPv4(v4[1]);
    if (!p) return null;
    str = `${str.slice(0, v4.index)}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = str.split('::');
  if (halves.length > 2) return null;
  const parseHalf = (h) => (h === '' ? [] : h.split(':').map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)));
  const left = parseHalf(halves[0]);
  const right = halves.length === 2 ? parseHalf(halves[1]) : null;
  if ([...left, ...(right || [])].some(Number.isNaN)) return null;
  if (right === null) return left.length === 8 ? left : null;
  if (left.length + right.length > 7) return null;
  return [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
}

function classifyIPv4([a, b]) {
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'private'; // CGNAT shared space
  if (a === 169 && b === 254) return 'linkLocal'; // incl. cloud metadata
  if (a >= 224 && a <= 239) return 'multicast';
  if (
    a === 0 || a >= 240 || // "this host" / reserved (incl. broadcast)
    (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || // IETF special / benchmarking
    (a === 192 && b === 88) || // 6to4 relay anycast (deprecated)
    (a === 198 && b === 51) || (a === 203 && b === 0) // TEST-NET-2/3 (192.0.2.0/24 covered by 192.0)
  ) return 'reserved';
  return 'public';
}

function classifyIPv6(g) {
  const is = (...prefix) => prefix.every((v, i) => g[i] === v);
  if (g.every((v) => v === 0)) return 'reserved'; // :: unspecified
  if (is(0, 0, 0, 0, 0, 0, 0, 1)) return 'loopback'; // ::1
  // ::ffff:a.b.c.d — classify by the embedded IPv4 address.
  if (is(0, 0, 0, 0, 0, 0xffff)) return classifyIPv4([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
  // 64:ff9b::/96 NAT64 embeds an IPv4 address in the last 32 bits.
  if (is(0x64, 0xff9b, 0, 0, 0, 0)) return classifyIPv4([g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]);
  if ((g[0] & 0xfe00) === 0xfc00) return 'private'; // fc00::/7 unique-local (incl. fd00:ec2::254 metadata)
  if ((g[0] & 0xffc0) === 0xfe80) return 'linkLocal'; // fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return 'multicast';
  if (is(0x100, 0, 0, 0)) return 'reserved'; // 100::/64 discard-only
  if (is(0x2001, 0xdb8)) return 'reserved'; // documentation
  if (is(0x2001, 0) || is(0x2001, 0x10) || is(0x2001, 0x20)) return 'reserved'; // Teredo/ORCHID-ish special
  return 'public';
}

// 'public' | 'private' | 'loopback' | 'linkLocal' | 'multicast' | 'reserved' | 'metadata' | null (not an IP)
function classifyIp(ip) {
  const s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (METADATA_IPS.has(s)) return 'metadata';
  const v4 = parseIPv4(s);
  if (v4) return classifyIPv4(v4);
  if (s.includes(':')) {
    const g = parseIPv6(s);
    if (!g) return 'reserved'; // unparseable colon form: fail closed
    // Normalised metadata check (fd00:ec2::254 written in any form).
    if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g.slice(2, 7).every((v) => v === 0) && g[7] === 0x254) return 'metadata';
    return classifyIPv6(g);
  }
  return null;
}

function classAllowed(cls, { allowPrivate = false } = {}) {
  if (cls === 'public') return true;
  if ((cls === 'private' || cls === 'loopback') && allowPrivate) return true;
  return false; // metadata / linkLocal / multicast / reserved: never
}

// Validate a URL string against policy. Returns the URL object.
// Throws Error (code SSRF_BLOCKED) with a shop-readable message.
function assertUrlAllowed(raw, { allowPrivate = false, requireHttps = false } = {}) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw ssrfError('Enter a valid URL, e.g. https://example.com');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw ssrfError('URL must start with http:// or https://');
  if (requireHttps && url.protocol !== 'https:') throw ssrfError('This URL must use https://');
  if (url.username || url.password) throw ssrfError('Do not put a username or password inside the URL');
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host) throw ssrfError('Enter a valid URL, e.g. https://example.com');
  if (METADATA_HOSTS.has(host)) throw ssrfError('That address is not allowed');
  if (host === 'localhost' || host.endsWith('.localhost')) {
    if (!allowPrivate) throw ssrfError('That address is not allowed');
    return url;
  }
  const cls = classifyIp(host);
  if (cls && !classAllowed(cls, { allowPrivate })) throw ssrfError('That address is not allowed');
  return url;
}

const defaultLookup = (hostname) =>
  new Promise((resolve, reject) => {
    dns.lookup(hostname, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs)));
  });

// Resolve + policy-check every address; returns the address to connect to.
// IP literals skip DNS. Any disallowed answer poisons the whole name
// (a rebinding resolver mixing public+private answers is refused).
async function resolvePinned(url, { allowPrivate = false, lookupImpl = defaultLookup } = {}) {
  const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  const literal = classifyIp(host);
  if (literal) return { address: host, family: host.includes(':') ? 6 : 4 };
  const addrs = await lookupImpl(host);
  if (!Array.isArray(addrs) || addrs.length === 0) throw ssrfError(`Could not resolve ${host}`);
  for (const a of addrs) {
    const cls = classifyIp(a.address);
    if (!cls || !classAllowed(cls, { allowPrivate })) throw ssrfError('That address is not allowed');
  }
  return addrs[0];
}

function oneRequest(url, pinned, { method, headers, body, timeoutMs, maxBytes, signal }) {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const cleanHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
      const lk = k.toLowerCase();
      if (lk === 'host' || lk === 'content-length' || lk === 'connection') continue;
      cleanHeaders[k] = v;
    }
    if (!Object.keys(cleanHeaders).some((k) => k.toLowerCase() === 'accept-encoding')) {
      cleanHeaders['Accept-Encoding'] = 'identity'; // body cap counts real bytes; no gzip surprises
    }
    const bodyBuf = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    if (bodyBuf) cleanHeaders['Content-Length'] = bodyBuf.length;

    const req = (isHttps ? https : http).request(
      {
        host: pinned.address,
        family: pinned.family,
        port: url.port ? Number(url.port) : isHttps ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        method,
        headers: { ...cleanHeaders, Host: url.host },
        // Certificate is checked against the original hostname, not the
        // pinned IP (unless the URL itself used an IP literal).
        ...(isHttps && !classifyIp(host) ? { servername: host } : {}),
        agent: false,
        signal,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > maxBytes) {
            reject(Object.assign(new Error(`Response larger than ${maxBytes} bytes`), { code: 'RESPONSE_TOO_LARGE' }));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const buf = Buffer.concat(chunks, total);
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            headers: res.headers,
            text: async () => buf.toString('utf8'),
            json: async () => JSON.parse(buf.toString('utf8')),
            arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
          });
        });
        res.on('error', reject);
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error(`Request timed out after ${timeoutMs}ms`), { name: 'TimeoutError' })));
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

// fetch()-shaped, SSRF-pinned. Defaults are the strict ones: no redirects
// followed, 2 MB body cap, public addresses only.
async function safeFetch(rawUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 8000,
    maxBytes = 2 * 1024 * 1024,
    allowPrivate = false,
    requireHttps = false,
    maxRedirects = 0,
    lookupImpl,
  } = options;
  let url = assertUrlAllowed(rawUrl, { allowPrivate, requireHttps });
  let currentMethod = method;
  let currentBody = body;
  let currentHeaders = { ...headers };

  for (let hop = 0; ; hop++) {
    const pinned = await resolvePinned(url, { allowPrivate, lookupImpl });
    const res = await oneRequest(url, pinned, {
      method: currentMethod, headers: currentHeaders, body: currentBody, timeoutMs, maxBytes, signal: options.signal,
    });
    const location = res.headers.location;
    if (![301, 302, 303, 307, 308].includes(res.status) || !location) return res;
    if (hop >= maxRedirects) {
      throw Object.assign(new Error(`Refusing to follow redirect (HTTP ${res.status}) to ${location}`), { code: 'REDIRECT_REFUSED', status: res.status });
    }
    const next = assertUrlAllowed(new URL(location, url).toString(), { allowPrivate, requireHttps });
    if (url.protocol === 'https:' && next.protocol === 'http:') throw ssrfError('Refusing https -> http redirect downgrade');
    if (next.origin !== url.origin) {
      currentHeaders = Object.fromEntries(
        Object.entries(currentHeaders).filter(([k]) => !CREDENTIAL_HEADERS.includes(k.toLowerCase()))
      );
    }
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === 'POST')) {
      currentMethod = 'GET';
      currentBody = undefined;
      currentHeaders = Object.fromEntries(
        Object.entries(currentHeaders).filter(([k]) => !['content-type', 'content-length'].includes(k.toLowerCase()))
      );
    }
    url = next;
  }
}

module.exports = { assertUrlAllowed, classifyIp, resolvePinned, safeFetch, ssrfError };
