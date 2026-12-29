// Backend Connection settings (Settings > Backend): which external service
// the shop has chosen to connect to, and an honest reachability test.
//
// IMPORTANT, by design: the billing database always stays on the shop
// device (Express + SQLite, offline-first). Choosing Supabase / Firebase /
// a custom server here records the connection details and proves they work;
// it does NOT move shop data, and no sync runs off the back of this config
// yet. The UI says this plainly — never present a saved cloud config as
// "your data is now in the cloud".
//
// Keys are stored AES-GCM encrypted (lib/secretBox.js) in
// ShopSettings.backendConfigEnc and are only ever returned masked, to an
// admin. Cashiers never see them (see routes/settings.js SECRET_COLUMNS).
//
// The probe runs server-side (the browser may be a Vercel shell with no
// route to the shop LAN, and CORS would block most of these anyway).
// Because an admin-supplied URL is fetched by the server, obvious SSRF
// targets are refused: non-http(s), credentials embedded in the URL, and
// cloud metadata addresses. A custom LAN server stays allowed — pointing
// at another machine in the shop is a legitimate use, and only a
// password-confirmed admin can save/test a config.

const { assertUrlAllowed, safeFetch } = require('./ssrf');

const PROVIDERS = ['local', 'supabase', 'firebase', 'custom'];
const PROBE_TIMEOUT_MS = 8_000;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function cleanString(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

// Refuse URLs the server must never fetch on an admin's behalf. Delegates
// to lib/ssrf.js: metadata hostnames, link-local/multicast/reserved and
// cloud-metadata addresses are refused in IPv4 AND IPv6 form (incl.
// ::ffff:169.254.169.254 and fd00:ec2::254). Private/loopback stay allowed
// — a custom/self-hosted server on the shop LAN is a legitimate target for
// a password-confirmed admin (see file header). At probe time safeFetch
// additionally pins the DNS answer so rebinding cannot swap in a
// metadata address after this check.
function assertFetchableUrl(raw, { requireHttps = false } = {}) {
  try {
    return assertUrlAllowed(raw, { allowPrivate: true, requireHttps });
  } catch (err) {
    // Keep the provider-specific wording the settings UI/tests expect.
    if (requireHttps && /must use https/.test(err.message)) throw new Error('This provider requires an https:// URL');
    throw err;
  }
}

// Validate + normalise a config for `provider`. Throws Error with a
// shop-readable message. Returns only the fields that provider uses, so
// switching providers never leaves another provider's keys lying around
// in the saved blob.
function validateBackendConfig(provider, input) {
  if (!PROVIDERS.includes(provider)) throw new Error('Unknown backend provider');
  const cfg = isPlainObject(input) ? input : {};

  if (provider === 'local') return {};

  if (provider === 'supabase') {
    const url = cleanString(cfg.supabaseUrl, 300).replace(/\/+$/, '');
    const anonKey = cleanString(cfg.supabaseAnonKey, 600);
    if (!url) throw new Error('Supabase project URL is required');
    assertFetchableUrl(url, { requireHttps: true });
    if (!anonKey) throw new Error('Supabase anon / publishable key is required');
    if (/service_role/i.test(anonKey)) {
      throw new Error('That looks like a service_role key — paste the anon / publishable key instead');
    }
    return { supabaseUrl: url, supabaseAnonKey: anonKey };
  }

  if (provider === 'firebase') {
    const projectId = cleanString(cfg.firebaseProjectId, 100);
    const apiKey = cleanString(cfg.firebaseApiKey, 200);
    const rtdbUrl = cleanString(cfg.firebaseRtdbUrl, 300).replace(/\/+$/, '');
    if (!projectId) throw new Error('Firebase project ID is required');
    if (!/^[a-z0-9][a-z0-9-]{2,98}[a-z0-9]$/.test(projectId)) {
      throw new Error('Firebase project ID looks invalid (lowercase letters, numbers and hyphens)');
    }
    if (!apiKey) throw new Error('Firebase web API key is required');
    if (rtdbUrl) assertFetchableUrl(rtdbUrl, { requireHttps: true });
    return { firebaseProjectId: projectId, firebaseApiKey: apiKey, ...(rtdbUrl ? { firebaseRtdbUrl: rtdbUrl } : {}) };
  }

  // custom
  const url = cleanString(cfg.customUrl, 300).replace(/\/+$/, '');
  if (!url) throw new Error('Custom server URL is required');
  assertFetchableUrl(url);
  return { customUrl: url };
}

// Masked view for the admin UI: enough to recognise which key is saved,
// never the key itself.
function maskSecret(v) {
  const s = String(v || '');
  if (!s) return '';
  if (s.length <= 8) return '••••••••';
  return `${s.slice(0, 4)}••••••••${s.slice(-4)}`;
}

function maskedBackendConfig(provider, cfg) {
  const c = isPlainObject(cfg) ? cfg : {};
  if (provider === 'supabase') {
    return { supabaseUrl: c.supabaseUrl || '', supabaseAnonKeyMasked: maskSecret(c.supabaseAnonKey), hasSupabaseAnonKey: Boolean(c.supabaseAnonKey) };
  }
  if (provider === 'firebase') {
    return {
      firebaseProjectId: c.firebaseProjectId || '',
      firebaseApiKeyMasked: maskSecret(c.firebaseApiKey),
      hasFirebaseApiKey: Boolean(c.firebaseApiKey),
      firebaseRtdbUrl: c.firebaseRtdbUrl || '',
    };
  }
  if (provider === 'custom') return { customUrl: c.customUrl || '' };
  return {};
}

// When the admin saves/tests without re-typing a key (the field shows the
// masked placeholder), keep the stored key instead of wiping it.
function mergeWithStored(provider, incoming, stored) {
  const inc = isPlainObject(incoming) ? { ...incoming } : {};
  const old = isPlainObject(stored) ? stored : {};
  if (provider === 'supabase' && !cleanString(inc.supabaseAnonKey, 600)) inc.supabaseAnonKey = old.supabaseAnonKey || '';
  if (provider === 'firebase' && !cleanString(inc.firebaseApiKey, 200)) inc.firebaseApiKey = old.firebaseApiKey || '';
  return inc;
}

// ---- Stored-secret exfiltration guard --------------------------------------
// mergeWithStored() reuses the saved key when the form field is blank. That
// is only safe while the destination is the one the key was saved for: a
// stolen admin session could otherwise point the URL at an attacker's
// server and have the server POST the stored key there. Callers must
// require a password confirmation (or a freshly re-entered key, which this
// returns false for) whenever this is true.
function originOf(raw) {
  try { return new URL(String(raw || '')).origin; } catch { return String(raw || '').trim().replace(/\/+$/, ''); }
}

function storedSecretToNewDestination(provider, incoming, stored) {
  const inc = isPlainObject(incoming) ? incoming : {};
  const old = isPlainObject(stored) ? stored : {};
  if (provider === 'supabase') {
    if (cleanString(inc.supabaseAnonKey, 600) || !old.supabaseAnonKey) return false; // re-entered, or nothing stored
    return originOf(inc.supabaseUrl) !== originOf(old.supabaseUrl);
  }
  if (provider === 'firebase') {
    if (cleanString(inc.firebaseApiKey, 200) || !old.firebaseApiKey) return false;
    // The key is sent to firestore.googleapis.com scoped by project ID, so
    // a changed project is the changed destination.
    return cleanString(inc.firebaseProjectId, 100) !== cleanString(old.firebaseProjectId, 100);
  }
  return false; // local/custom carry no stored secret
}

// ---- Probe interpretation (pure, unit-tested) -----------------------------
// Every result: { ok, reachable, status, detail }.
//   ok        — the service answered AND accepted what we sent.
//   reachable — something answered, but ok is false (wrong key, rules
//               deny, auth required). Never upgraded to ok on a guess.

function interpretSupabase(status) {
  if (status === 200) return { ok: true, reachable: true, detail: 'Supabase REST API answered and accepted the key.' };
  if (status === 401 || status === 403) return { ok: false, reachable: true, detail: 'Supabase project reached, but the anon / publishable key was rejected. Check the key in Supabase > Project Settings > API.' };
  if (status === 404) return { ok: false, reachable: true, detail: 'That URL answered but has no Supabase REST API — check the project URL.' };
  return { ok: false, reachable: true, detail: `Supabase answered with HTTP ${status}; connection not confirmed.` };
}

function interpretFirebase(status, bodyText = '') {
  if (status === 200) return { ok: true, reachable: true, detail: 'Firebase project answered and accepted the web API key.' };
  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(bodyText)) {
    return { ok: false, reachable: true, detail: 'Firebase rejected the web API key. Copy it again from Firebase Console > Project settings.' };
  }
  if (status === 403) {
    return { ok: false, reachable: true, detail: 'Firebase project reached, but Firestore rules / API permissions deny this read. The project exists; access is not confirmed.' };
  }
  if (status === 404) return { ok: false, reachable: true, detail: 'Firebase project or Firestore database not found — check the project ID (and that Firestore is created).' };
  return { ok: false, reachable: true, detail: `Firebase answered with HTTP ${status}; connection not confirmed.` };
}

function interpretCustom(status, bodyText = '') {
  if (status === 200) {
    let note = '';
    try {
      const j = JSON.parse(bodyText);
      if (j && (j.status === 'ok' || j.ok === true)) note = ' Health endpoint reports OK.';
    } catch { /* a 200 from /health is enough; body shape is the server's choice */ }
    return { ok: true, reachable: true, detail: `Custom server health endpoint answered.${note}` };
  }
  if (status === 401 || status === 403) return { ok: false, reachable: true, detail: 'Server reached, but its health endpoint requires authentication — connection not confirmed.' };
  return { ok: false, reachable: true, detail: `Custom server answered with HTTP ${status}; connection not confirmed.` };
}

async function timedFetch(fetchImpl, url, options = {}) {
  const started = Date.now();
  // Real probes go through the SSRF-pinned fetcher (DNS pinned, redirects
  // refused, body capped); injected fetchImpl is the unit-test seam.
  const res = fetchImpl === fetch
    ? await safeFetch(url, { ...options, timeoutMs: PROBE_TIMEOUT_MS, maxBytes: 256 * 1024, allowPrivate: true })
        .catch((err) => {
          // A redirect is refused (credentials must not travel to the
          // Location host), but something DID answer: report its status.
          if (err.code === 'REDIRECT_REFUSED') return { status: err.status, text: async () => '' };
          throw err;
        })
    : await fetchImpl(url, {
        ...options,
        redirect: 'manual',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
  const bodyText = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
  return { status: res.status, bodyText: String(bodyText || '').slice(0, 2000), latencyMs: Date.now() - started };
}

function networkFailure(err, latencyMs) {
  const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
  return {
    ok: false,
    reachable: false,
    status: null,
    latencyMs,
    detail: timedOut
      ? `No answer within ${PROBE_TIMEOUT_MS / 1000} seconds — check the address and that this device has internet.`
      : 'Could not reach that address — check the URL and that this device has internet.',
  };
}

// Probe a validated config. `fetchImpl` is injectable for tests; `localCheck`
// proves the on-device backend (DB ping) for the local provider.
async function probeBackend(provider, cfg, { fetchImpl = fetch, localCheck } = {}) {
  const started = Date.now();
  try {
    if (provider === 'local') {
      if (localCheck) await localCheck();
      return { ok: true, reachable: true, status: 200, latencyMs: Date.now() - started, detail: 'Shop device backend and database are answering.' };
    }
    if (provider === 'supabase') {
      const r = await timedFetch(fetchImpl, `${cfg.supabaseUrl}/rest/v1/`, {
        headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${cfg.supabaseAnonKey}` },
      });
      return { ...interpretSupabase(r.status), status: r.status, latencyMs: r.latencyMs };
    }
    if (provider === 'firebase') {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.firebaseProjectId)}/databases/(default)/documents?key=${encodeURIComponent(cfg.firebaseApiKey)}&pageSize=1`;
      const r = await timedFetch(fetchImpl, url);
      const out = { ...interpretFirebase(r.status, r.bodyText), status: r.status, latencyMs: r.latencyMs };
      // Optional Realtime Database check, only reported when configured —
      // it never upgrades a failed Firestore result to success.
      if (cfg.firebaseRtdbUrl) {
        try {
          const rt = await timedFetch(fetchImpl, `${cfg.firebaseRtdbUrl}/.json?shallow=true`);
          out.detail += rt.status === 200
            ? ' Realtime Database also answered.'
            : ` Realtime Database answered HTTP ${rt.status} (rules may require sign-in).`;
        } catch {
          out.detail += ' Realtime Database could not be reached.';
        }
      }
      return out;
    }
    // custom: /health first, then the NFS-POS style /api/health.
    let r = await timedFetch(fetchImpl, `${cfg.customUrl}/health`);
    if (r.status === 404) r = await timedFetch(fetchImpl, `${cfg.customUrl}/api/health`);
    return { ...interpretCustom(r.status, r.bodyText), status: r.status, latencyMs: r.latencyMs };
  } catch (err) {
    if (provider === 'local') {
      return { ok: false, reachable: false, status: null, latencyMs: Date.now() - started, detail: 'Shop device database did not answer.' };
    }
    return networkFailure(err, Date.now() - started);
  }
}

module.exports = {
  PROVIDERS,
  validateBackendConfig,
  maskedBackendConfig,
  maskSecret,
  mergeWithStored,
  storedSecretToNewDestination,
  interpretSupabase,
  interpretFirebase,
  interpretCustom,
  probeBackend,
};
