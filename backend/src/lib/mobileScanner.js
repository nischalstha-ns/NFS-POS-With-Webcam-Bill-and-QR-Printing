// Wireless mobile scanner — core state machine (transport-agnostic).
//
// Flow: a signed-in POS user creates a short-lived pairing token (shown as
// a QR / link), a phone claims it once (or up to maxUses times) and gets a
// long-lived device session token. The phone then sends scanned codes;
// each accepted scan is looked up and broadcast as an event to POS
// subscribers (WebSocket) and kept in a small ring buffer for polling.
//
// Security posture:
//   - Pairing and session tokens are crypto-random; only their SHA-256
//     hashes are ever stored (memory + the JSON file on disk), so a leaked
//     data folder does not hand out live scanner sessions.
//   - Pairing tokens expire (default 10 min) and are use-limited
//     (default 1 claim). Device sessions expire (default 12 h) and can be
//     revoked individually from the POS.
//   - Per-device rate limit (default 120 scans/min) and duplicate
//     protection (same device + code inside the cooldown is acknowledged
//     as 'duplicate' without emitting a second POS event) — phone cameras
//     happily decode the same barcode many times a second.
//
// Everything time/IO-shaped is injectable for tests: `now`, `lookup`,
// `persistPath` (false disables persistence entirely).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./dataDir');
const { lookupScanCode, minimalProduct } = require('./scanLookup');

const DEFAULT_CONFIG = {
  duplicateCooldownMs: 1500,
  sessionHours: 12,
  pairingMinutes: 10,
  maxUses: 1,
};

// Valid ranges for PUT /config and pairing overrides. Fractional
// sessionHours/pairingMinutes are allowed (e.g. 0.5 = 30 min).
const CONFIG_RULES = {
  duplicateCooldownMs: { min: 0, max: 60_000, integer: true },
  sessionHours: { min: 0.05, max: 24 * 30 },
  pairingMinutes: { min: 1, max: 24 * 60 },
  maxUses: { min: 1, max: 100, integer: true },
};

const EVENT_RING_SIZE = 100;
const DEFAULT_RATE_LIMIT_PER_MINUTE = 120;

function httpError(message, status, code) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function newToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function validateConfigPatch(patch, { partial = true } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError('Config must be an object', 400, 'INVALID_CONFIG');
  }
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    const rule = CONFIG_RULES[key];
    if (!rule) throw httpError(`Unknown config key: ${key}`, 400, 'INVALID_CONFIG');
    const n = Number(value);
    if (!Number.isFinite(n) || n < rule.min || n > rule.max || (rule.integer && !Number.isInteger(n))) {
      throw httpError(
        `${key} must be ${rule.integer ? 'an integer ' : ''}between ${rule.min} and ${rule.max}`,
        400,
        'INVALID_CONFIG'
      );
    }
    out[key] = n;
  }
  if (!partial && Object.keys(out).length === 0) throw httpError('No config values given', 400, 'INVALID_CONFIG');
  return out;
}

function createMobileScanner(opts = {}) {
  const now = opts.now || (() => Date.now());
  const lookup = opts.lookup || ((code) => lookupScanCode(code));
  const rateLimitPerMinute = opts.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT_PER_MINUTE;
  const persistPath =
    opts.persistPath === false || opts.persist === false
      ? null
      : opts.persistPath || path.join(opts.dataDir || DATA_DIR, 'mobile-scanner.json');

  let config = { ...DEFAULT_CONFIG, ...validateConfigPatch(opts.config || {}) };
  const pairings = new Map(); // tokenHash -> { id, hash, createdAt, expiresAt, maxUses, uses, createdBy }
  const devices = new Map(); // deviceId -> { id, name, sessionHash, createdAt, expiresAt, lastSeenAt, lastScanAt }
  const events = []; // ring buffer, oldest first
  let lastSeq = 0;

  const subscribers = new Set(); // POS event listeners
  const revokeListeners = new Set();

  // Per-device transient state (never persisted).
  const scanTimestamps = new Map(); // deviceId -> number[] (rate-limit window)
  const lastAcceptedScan = new Map(); // deviceId -> { code, at }

  // ---- persistence -------------------------------------------------------
  function persist() {
    if (!persistPath) return;
    const data = {
      version: 1,
      config,
      lastSeq,
      pairings: [...pairings.values()],
      devices: [...devices.values()],
    };
    try {
      fs.mkdirSync(path.dirname(persistPath), { recursive: true });
      const tmp = `${persistPath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, persistPath); // atomic on the same filesystem
    } catch (err) {
      // A scanner that cannot persist still works for this run; surface it
      // in the log rather than failing scans at the till.
      console.error('mobile-scanner: failed to persist state:', err.message);
    }
  }

  function load() {
    if (!persistPath) return;
    let raw;
    try {
      raw = fs.readFileSync(persistPath, 'utf8');
    } catch {
      return; // first run — no file yet
    }
    try {
      const data = JSON.parse(raw);
      if (data.config) config = { ...DEFAULT_CONFIG, ...validateConfigPatch(data.config) };
      if (Number.isInteger(data.lastSeq)) lastSeq = data.lastSeq;
      for (const p of data.pairings || []) {
        if (p && p.hash && p.expiresAt > now() && p.uses < p.maxUses) pairings.set(p.hash, p);
      }
      for (const d of data.devices || []) {
        if (d && d.id && d.sessionHash) devices.set(d.id, d);
      }
    } catch (err) {
      console.error('mobile-scanner: ignoring unreadable state file:', err.message);
    }
  }
  load();

  // ---- helpers -----------------------------------------------------------
  const iso = (ms) => new Date(ms).toISOString();

  function prunePairings() {
    const t = now();
    for (const [hash, p] of pairings) {
      if (p.expiresAt <= t || p.uses >= p.maxUses) pairings.delete(hash);
    }
  }

  function publicDevice(d) {
    return {
      id: d.id,
      name: d.name,
      createdAt: iso(d.createdAt),
      expiresAt: iso(d.expiresAt),
      lastSeenAt: d.lastSeenAt ? iso(d.lastSeenAt) : null,
      lastScanAt: d.lastScanAt ? iso(d.lastScanAt) : null,
      expired: d.expiresAt <= now(),
    };
  }

  function deviceBySession(sessionToken) {
    if (!sessionToken || typeof sessionToken !== 'string') return null;
    const hash = hashToken(sessionToken);
    for (const d of devices.values()) {
      // Both sides are SHA-256 hex of high-entropy tokens; a plain compare
      // is fine, but timingSafeEqual costs nothing here.
      const stored = Buffer.from(String(d.sessionHash));
      if (stored.length === hash.length && crypto.timingSafeEqual(stored, Buffer.from(hash))) return d;
    }
    return null;
  }

  function emitEvent(event) {
    events.push(event);
    if (events.length > EVENT_RING_SIZE) events.splice(0, events.length - EVENT_RING_SIZE);
    for (const fn of subscribers) {
      try {
        fn(event);
      } catch (err) {
        console.error('mobile-scanner: subscriber failed:', err.message);
      }
    }
    return event;
  }

  // ---- pairing -----------------------------------------------------------
  function createPairing({ maxUses, minutes, createdBy } = {}) {
    const patch = {};
    if (maxUses !== undefined) patch.maxUses = maxUses;
    if (minutes !== undefined) patch.pairingMinutes = minutes;
    const valid = validateConfigPatch(patch);
    const uses = valid.maxUses ?? config.maxUses;
    const mins = valid.pairingMinutes ?? config.pairingMinutes;

    prunePairings();
    const pairToken = newToken(24);
    const t = now();
    const record = {
      id: crypto.randomUUID(),
      hash: hashToken(pairToken),
      createdAt: t,
      expiresAt: t + mins * 60_000,
      maxUses: uses,
      uses: 0,
      createdBy: createdBy ?? null,
    };
    pairings.set(record.hash, record);
    persist();
    return { pairToken, expiresAt: iso(record.expiresAt), maxUses: uses, pairingId: record.id };
  }

  function claim(pairToken, deviceName) {
    if (!pairToken || typeof pairToken !== 'string') {
      throw httpError('Pairing token required', 400, 'PAIRING_REQUIRED');
    }
    const record = pairings.get(hashToken(pairToken.trim()));
    if (!record) throw httpError('Invalid pairing token', 401, 'INVALID_PAIRING');
    if (record.expiresAt <= now()) {
      pairings.delete(record.hash);
      persist();
      throw httpError('Pairing token has expired — generate a new QR code on the POS', 410, 'PAIRING_EXPIRED');
    }
    if (record.uses >= record.maxUses) {
      pairings.delete(record.hash);
      persist();
      throw httpError('Pairing token has already been used', 410, 'PAIRING_USED');
    }
    record.uses += 1;
    if (record.uses >= record.maxUses) pairings.delete(record.hash);

    const t = now();
    const sessionToken = newToken(32);
    const device = {
      id: crypto.randomUUID(),
      name: String(deviceName || '').trim().slice(0, 60) || 'Mobile scanner',
      sessionHash: hashToken(sessionToken),
      createdAt: t,
      expiresAt: t + config.sessionHours * 3_600_000,
      lastSeenAt: t,
      lastScanAt: null,
    };
    devices.set(device.id, device);
    persist();
    return {
      deviceId: device.id,
      sessionToken,
      expiresAt: iso(device.expiresAt),
      device: publicDevice(device),
      config: { ...config },
    };
  }

  // ---- devices -----------------------------------------------------------
  function validateSession(sessionToken) {
    const device = deviceBySession(sessionToken);
    if (!device || device.expiresAt <= now()) return null;
    return publicDevice(device);
  }

  function touchDevice(sessionToken) {
    const device = deviceBySession(sessionToken);
    if (!device || device.expiresAt <= now()) return null;
    device.lastSeenAt = now();
    return publicDevice(device);
  }

  function listDevices() {
    return [...devices.values()]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(publicDevice);
  }

  function revokeDevice(deviceId) {
    const existed = devices.delete(deviceId);
    if (!existed) return false;
    scanTimestamps.delete(deviceId);
    lastAcceptedScan.delete(deviceId);
    persist();
    for (const fn of revokeListeners) {
      try {
        fn(deviceId);
      } catch (err) {
        console.error('mobile-scanner: revoke listener failed:', err.message);
      }
    }
    return true;
  }

  function onRevoke(fn) {
    revokeListeners.add(fn);
    return () => revokeListeners.delete(fn);
  }

  // ---- config ------------------------------------------------------------
  function getConfig() {
    return { ...config };
  }

  function setConfig(patch) {
    const valid = validateConfigPatch(patch, { partial: false });
    config = { ...config, ...valid };
    persist();
    return getConfig();
  }

  // ---- scanning ----------------------------------------------------------
  // Returns one of:
  //   { status: 'ok', ...event }            event.type === 'scan'
  //   { status: 'unknown', ...event }       event.type === 'scan-error'
  //   { status: 'duplicate', code, deviceId, deviceName, at }
  //   { status: 'rate-limited', code, deviceId, deviceName, at, retryAfterMs }
  // 'ok' and 'unknown' are broadcast to subscribers and ring-buffered;
  // 'duplicate' and 'rate-limited' emit nothing.
  async function handleScan(sessionToken, rawCode) {
    const device = deviceBySession(sessionToken);
    if (!device || device.expiresAt <= now()) {
      throw httpError('Scanner session is invalid or expired — pair the phone again', 401, 'INVALID_SESSION');
    }
    const code = String(rawCode ?? '').trim();
    if (!code || code.length > 512) throw httpError('Invalid code', 400, 'INVALID_CODE');

    const t = now();
    device.lastSeenAt = t;

    // Rate limit: sliding 60 s window per device, counted before the
    // duplicate check so a camera spamming one barcode is still capped.
    const stamps = (scanTimestamps.get(device.id) || []).filter((ts) => t - ts < 60_000);
    if (stamps.length >= rateLimitPerMinute) {
      scanTimestamps.set(device.id, stamps);
      return {
        status: 'rate-limited',
        code,
        deviceId: device.id,
        deviceName: device.name,
        at: iso(t),
        retryAfterMs: Math.max(0, 60_000 - (t - stamps[0])),
        message: 'Scanning too fast — slow down a moment',
      };
    }
    stamps.push(t);
    scanTimestamps.set(device.id, stamps);

    const last = lastAcceptedScan.get(device.id);
    if (last && last.code === code && t - last.at < config.duplicateCooldownMs) {
      return {
        status: 'duplicate',
        code,
        deviceId: device.id,
        deviceName: device.name,
        at: iso(t),
        message: 'Already scanned',
      };
    }
    lastAcceptedScan.set(device.id, { code, at: t });
    device.lastScanAt = t;

    const hit = await lookup(code);
    if (hit?.error) {
      const event = {
        seq: ++lastSeq, type: 'scan-error', status: 'unit-unavailable', code,
        deviceId: device.id, deviceName: device.name, at: iso(t),
        product: null, unitCode: hit.unitCode || null, message: hit.error,
      };
      emitEvent(event);
      return event;
    }
    if (!hit || !hit.product) {
      const event = {
        seq: ++lastSeq,
        type: 'scan-error',
        status: 'unknown',
        code,
        deviceId: device.id,
        deviceName: device.name,
        at: iso(t),
        product: null,
        message: 'No product matches that code',
      };
      emitEvent(event);
      return event;
    }

    // Resolve the pinned variant whether the lookup returned the row
    // itself or only its id.
    const variant =
      hit.variant ||
      (hit.variantId ? (hit.product.variants || []).find((v) => v.id === hit.variantId) || null : null);
    const event = {
      seq: ++lastSeq,
      type: 'scan',
      status: 'ok',
      code,
      deviceId: device.id,
      deviceName: device.name,
      at: iso(t),
      product: minimalProduct(hit.product, variant),
      variantId: hit.variantId ?? variant?.id ?? null,
      variantLabel: hit.variantLabel ?? null,
      unitCode: hit.unitCode ?? null,
    };
    emitEvent(event);
    return event;
  }

  // ---- events ------------------------------------------------------------
  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  function eventsSince(since = 0) {
    const n = Number(since);
    const from = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    // `seq` mirrors `lastSeq`: the POS polling client reads the high-water
    // mark as `seq` (frontend/lib/mobileScanner.ts EventsResponse).
    return { events: events.filter((e) => e.seq > from), lastSeq, seq: lastSeq };
  }

  return {
    createPairing,
    claim,
    revokeDevice,
    onRevoke,
    listDevices,
    validateSession,
    touchDevice,
    getConfig,
    setConfig,
    handleScan,
    subscribe,
    eventsSince,
    getEvents: eventsSince,
    get lastSeq() {
      return lastSeq;
    },
    // Exposed for tests/diagnostics; never contains raw tokens.
    _persistPath: persistPath,
  };
}

let singleton = null;
function getMobileScanner() {
  if (!singleton) singleton = createMobileScanner();
  return singleton;
}

// Test-only: drop the singleton so a fresh one re-reads persisted state.
function _resetMobileScanner() {
  singleton = null;
}

module.exports = {
  createMobileScanner,
  getMobileScanner,
  _resetMobileScanner,
  DEFAULT_CONFIG,
  EVENT_RING_SIZE,
};
