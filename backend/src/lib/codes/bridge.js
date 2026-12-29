// Client for the host-side print bridge (separate zero-dep service on the
// shop device; the backend in Docker cannot see host printers itself).
//
// Bridge contract (print-bridge/server.js):
//   GET  /health            -> {ok,platform,version} (no auth)
//   GET  /printers          -> {printers:[{key,name,model,connection,isDefault,status,capabilities}]}
//   POST /print             {printerKey, kind:'pdf'|'raw', language?, copies?, media?, dataBase64}
//                           -> {jobId, status:'SUBMITTED'}
//   POST /test              {printerKey} -> {jobId, status}
// Auth: header `x-bridge-token` when a token is configured.
// Every call times out at 3s; an absent/unreachable bridge is reported
// honestly as {connected:false} — never simulated success.
const { getPrintSettings } = require('./service');
const { safeFetch } = require('../ssrf');

const TIMEOUT_MS = 3000;

async function bridgeConfig(db) {
  const s = await getPrintSettings(db);
  return { url: (s.bridgeUrl || '').replace(/\/+$/, ''), token: s.bridgeToken || '', tokenSet: s.tokenSet };
}

async function bridgeFetch(db, path, { method = 'GET', body } = {}) {
  const { url, token } = await bridgeConfig(db);
  if (!url) return { connected: false, error: 'Print bridge is not configured (set PRINT_BRIDGE_URL or the Codes bridge URL)' };
  try {
    // The bridge legitimately lives on the shop LAN / host gateway, so
    // private addresses are allowed — but metadata/link-local targets and
    // redirects (which would carry x-bridge-token elsewhere) are refused.
    const res = await safeFetch(`${url}${path}`, {
      method,
      timeoutMs: TIMEOUT_MS,
      allowPrivate: true,
      headers: {
        'content-type': 'application/json',
        ...(token ? { 'x-bridge-token': token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 500) }; }
    if (!res.ok) {
      return { connected: true, ok: false, status: res.status, data, error: data?.error || `Bridge responded ${res.status}` };
    }
    return { connected: true, ok: true, status: res.status, data };
  } catch (err) {
    const reason = err.name === 'AbortError' || err.name === 'TimeoutError' ? `timed out after ${TIMEOUT_MS}ms` : err.message;
    return { connected: false, error: `Print bridge unreachable at ${url}: ${reason}` };
  }
}

async function bridgeStatus(db) {
  const { url, tokenSet } = await bridgeConfig(db);
  if (!url) return { connected: false, configured: false, bridgeUrl: '', tokenSet, error: 'Print bridge is not configured' };
  const r = await bridgeFetch(db, '/health');
  return {
    connected: Boolean(r.connected && r.ok),
    configured: true,
    bridgeUrl: url,
    tokenSet,
    ...(r.ok ? { bridge: r.data } : { error: r.error }),
  };
}

// Merge bridge-discovered printers with saved Printer rows (role/language).
// Discovered printers are upserted (lastSeenAt) so they remain "known"
// when the bridge later goes away. Unreachable bridge => saved only.
async function listPrinters(db) {
  const r = await bridgeFetch(db, '/printers');
  let discovered = [];
  if (r.ok) {
    const list = Array.isArray(r.data) ? r.data : (r.data?.printers || []);
    discovered = list.filter((p) => p && (p.key || p.name)).map((p) => ({
      key: String(p.key || p.name),
      name: String(p.name || p.key),
      model: p.model ?? null, connection: p.connection ?? null,
      isDefault: Boolean(p.isDefault), status: p.status ?? null,
      capabilities: p.capabilities ?? null,
    }));
    for (const p of discovered) {
      await db.printer.upsert({
        where: { key: p.key },
        create: { key: p.key, name: p.name, capabilitiesJson: p.capabilities ? JSON.stringify(p.capabilities) : null, lastSeenAt: new Date() },
        update: { name: p.name, capabilitiesJson: p.capabilities ? JSON.stringify(p.capabilities) : undefined, lastSeenAt: new Date() },
      });
    }
  }
  const saved = await db.printer.findMany({ orderBy: { name: 'asc' } });
  const discoveredKeys = new Set(discovered.map((p) => p.key));
  return {
    connected: Boolean(r.ok),
    ...(r.ok ? {} : { error: r.error }),
    printers: saved.map((p) => ({
      id: p.id, key: p.key, name: p.name, role: p.role, language: p.language,
      capabilities: p.capabilitiesJson ? safeParse(p.capabilitiesJson) : null,
      ...(discovered.find((d) => d.key === p.key) ? { model: discovered.find((d) => d.key === p.key).model, connection: discovered.find((d) => d.key === p.key).connection, isDefault: discovered.find((d) => d.key === p.key).isDefault, status: discovered.find((d) => d.key === p.key).status } : { model: null, connection: null, isDefault: false, status: null }),
      lastSeenAt: p.lastSeenAt, discovered: discoveredKeys.has(p.key),
      createdAt: p.createdAt, updatedAt: p.updatedAt,
    })),
  };
}

const safeParse = (s) => { try { return JSON.parse(s); } catch { return null; } };

module.exports = { TIMEOUT_MS, bridgeConfig, bridgeFetch, bridgeStatus, listPrinters };
