// Wireless mobile scanner — HTTP + WebSocket surface over lib/mobileScanner.
//
// Mount (server.js):
//   const mobileScannerRoutes = require('./routes/mobileScanner');
//   app.use('/api/mobile-scanner', mobileScannerRoutes.router);
//   const httpServer = app.listen(...);            // keep the return value
//   mobileScannerRoutes.attachWebSocket(httpServer);
//
// HTTP (all JSON):
//   POST   /pairing        POS session   { maxUses?, minutes? }
//                          -> { pairToken, expiresAt, maxUses, path }
//                             path = '/mobile-scanner?pair=<token>' for the QR
//   GET    /devices        POS session   -> { devices, config, connected, posConnected }
//   DELETE /devices/:id    POS session   -> { ok: true } (also closes its sockets)
//   PUT    /config         POS admin     { duplicateCooldownMs?, sessionHours?,
//                                          pairingMinutes?, maxUses? } -> { config }
//   POST   /claim          public, rate-limited { pairToken, deviceName }
//                          -> { deviceId, sessionToken, expiresAt, device, config }
//   POST   /scan           header x-scanner-session, { code }
//                          -> scan result (status ok|unknown|duplicate), 429 if rate-limited
//   GET    /events?since=  POS session   -> { events, lastSeq } (polling fallback)
//   GET    /me             header x-scanner-session -> { device, config }
//
// WebSocket: ws(s)://<host>/api/mobile-scanner/ws
//   First message must authenticate within 5 s, else close 4401:
//     phone: { type: 'auth', role: 'scanner', sessionToken }
//     POS:   { type: 'auth', role: 'pos' }  + the normal session cookie
//   Reply: { type: 'auth-ok', role, device?, config, lastSeq }
//   Phone then sends { type: 'scan', code } and gets
//     { type: 'scan-result', status, seq?, code, product?, ... }.
//   POS sockets receive each broadcast event verbatim:
//     { seq, type: 'scan' | 'scan-error', status, code, deviceId,
//       deviceName, at, product }
//   Either side may send { type: 'ping' } -> { type: 'pong' }.
//   Server pings every 25 s and terminates sockets that stop answering.
//   Revoking a device closes its sockets (4403); an expired session is
//   closed on the next heartbeat/scan (4401).
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { requireAuth, requireAdmin, requireManagerOrAdmin, readSession, TOKEN_COOKIE } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { getMobileScanner } = require('../lib/mobileScanner');
const { attachUpgrade } = require('../lib/wsServer');

const WS_PATH = '/api/mobile-scanner/ws';
const AUTH_TIMEOUT_MS = 5_000;
const HEARTBEAT_MS = 25_000;

function sendError(res, err) {
  if (err && err.status) {
    return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  }
  console.error('mobile-scanner route failed:', err);
  return res.status(500).json({ error: 'Mobile scanner request failed' });
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      out[name] = part.slice(eq + 1).trim();
    }
  }
  return out;
}

// One context binds a scanner core to its router + live sockets, so the
// HTTP and WS sides always share state. The default context (exported
// router/attachWebSocket) uses the process singleton; tests may build
// their own with createMobileScannerModule(scanner).
function createMobileScannerModule(scanner) {
  const router = express.Router();
  const scannerSockets = new Map(); // deviceId -> Set<ws>
  const posSockets = new Set();

  const connectedScannerCount = () => {
    let n = 0;
    for (const set of scannerSockets.values()) n += set.size;
    return n;
  };

  // Broadcast accepted scans to every connected POS.
  scanner.subscribe((event) => {
    for (const ws of posSockets) ws.send(event);
  });
  // Revoking a device drops its live sockets immediately.
  scanner.onRevoke((deviceId) => {
    const set = scannerSockets.get(deviceId);
    if (!set) return;
    for (const ws of [...set]) ws.close(4403, 'device revoked');
  });

  // ---- POS-facing --------------------------------------------------------
  // Pairing creation and device revoke are manager/admin only: a pairing
  // QR is a credential that mints a scanner session, so cashiers neither
  // create pairings nor revoke other devices. Single-use is the default;
  // multi-use comes from the admin config (PUT /config) — a per-request
  // maxUses above the configured value is an admin-only override.
  router.post('/pairing', requireAuth, requireManagerOrAdmin, (req, res) => {
    try {
      const { maxUses, minutes } = req.body || {};
      if (maxUses !== undefined && Number(maxUses) > scanner.getConfig().maxUses && req.user?.role !== 'admin') {
        return res.status(403).json({ error: 'Multi-use pairings are set by an admin in scanner settings' });
      }
      if (minutes !== undefined && Number(minutes) > scanner.getConfig().pairingMinutes && req.user?.role !== 'admin') {
        return res.status(403).json({ error: 'Pairing lifetime is set by an admin in scanner settings' });
      }
      const pairing = scanner.createPairing({ maxUses, minutes, createdBy: req.user?.id ?? null });
      audit(req, 'mobile-scanner.pairing-create', 'MobileScanner', pairing.pairingId, {
        maxUses: pairing.maxUses, minutes: minutes ?? scanner.getConfig().pairingMinutes,
      });
      res.status(201).json({
        ...pairing,
        path: `/mobile-scanner?pair=${encodeURIComponent(pairing.pairToken)}`,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/devices', requireAuth, (req, res) => {
    const devices = scanner.listDevices().map((d) => ({
      ...d,
      connected: (scannerSockets.get(d.id)?.size || 0) > 0,
      connections: scannerSockets.get(d.id)?.size || 0,
    }));
    res.json({
      devices,
      config: scanner.getConfig(),
      connected: connectedScannerCount(),
      posConnected: posSockets.size,
    });
  });

  router.delete('/devices/:id', requireAuth, requireManagerOrAdmin, (req, res) => {
    if (!scanner.revokeDevice(req.params.id)) {
      return res.status(404).json({ error: 'Device not found' });
    }
    audit(req, 'mobile-scanner.device-revoke', 'MobileScanner', req.params.id, null);
    res.json({ ok: true });
  });

  router.put('/config', requireAuth, requireAdmin, (req, res) => {
    try {
      const config = scanner.setConfig(req.body || {});
      audit(req, 'mobile-scanner.config-update', 'MobileScanner', null, { ...config });
      res.json({ config });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/events', requireAuth, (req, res) => {
    res.json(scanner.eventsSince(req.query.since));
  });

  // ---- phone-facing ------------------------------------------------------
  // Claiming is the one unauthenticated write; the pairing token is
  // high-entropy and short-lived, and this limiter caps guessing volume.
  const claimLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many pairing attempts — wait a few minutes and try again' },
  });

  router.post('/claim', claimLimiter, (req, res) => {
    try {
      const { pairToken, deviceName } = req.body || {};
      res.status(201).json(scanner.claim(pairToken, deviceName));
    } catch (err) {
      sendError(res, err);
    }
  });

  const sessionTokenOf = (req) => req.get('x-scanner-session') || '';

  router.post('/scan', async (req, res) => {
    try {
      const result = await scanner.handleScan(sessionTokenOf(req), req.body?.code);
      res.status(result.status === 'rate-limited' ? 429 : 200).json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get('/me', (req, res) => {
    const device = scanner.touchDevice(sessionTokenOf(req));
    if (!device) return res.status(401).json({ error: 'Scanner session is invalid or expired', code: 'INVALID_SESSION' });
    res.json({ device, config: scanner.getConfig() });
  });

  // ---- WebSocket ---------------------------------------------------------
  function attachWebSocket(httpServer) {
    const detach = attachUpgrade(httpServer, WS_PATH, (ws, req) => {
      let role = null; // 'scanner' | 'pos' once authenticated
      let deviceId = null;
      let sessionToken = null;

      const authTimer = setTimeout(() => {
        if (!role) ws.close(4401, 'authentication timeout');
      }, AUTH_TIMEOUT_MS);
      authTimer.unref?.();

      const registerScanner = (device, token) => {
        role = 'scanner';
        deviceId = device.id;
        sessionToken = token;
        ws._scannerSessionToken = token; // heartbeat re-validates expiry
        if (!scannerSockets.has(deviceId)) scannerSockets.set(deviceId, new Set());
        scannerSockets.get(deviceId).add(ws);
      };

      ws.on('close', () => {
        clearTimeout(authTimer);
        posSockets.delete(ws);
        if (deviceId && scannerSockets.has(deviceId)) {
          scannerSockets.get(deviceId).delete(ws);
          if (scannerSockets.get(deviceId).size === 0) scannerSockets.delete(deviceId);
        }
      });

      ws.on('message', async (raw) => {
        let msg;
        try {
          msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
        } catch {
          ws.send({ type: 'error', error: 'Messages must be JSON' });
          return;
        }
        if (!msg || typeof msg !== 'object') {
          ws.send({ type: 'error', error: 'Messages must be JSON objects' });
          return;
        }

        if (!role) {
          if (msg.type !== 'auth') {
            ws.close(4401, 'first message must authenticate');
            return;
          }
          if (msg.role === 'scanner') {
            const device = scanner.touchDevice(msg.sessionToken);
            if (!device) return ws.close(4401, 'invalid scanner session');
            clearTimeout(authTimer);
            registerScanner(device, msg.sessionToken);
            ws.send({ type: 'auth-ok', role, device, config: scanner.getConfig(), lastSeq: scanner.lastSeq });
            return;
          }
          if (msg.role === 'pos') {
            // The POS browser sends its normal session cookie on upgrade.
            const cookies = parseCookies(req.headers.cookie);
            const session = await readSession({ cookies: { [TOKEN_COOKIE]: cookies[TOKEN_COOKIE] } });
            if (ws.closed) return;
            if (!session) return ws.close(4401, 'invalid POS session');
            clearTimeout(authTimer);
            role = 'pos';
            posSockets.add(ws);
            ws.send({ type: 'auth-ok', role, config: scanner.getConfig(), lastSeq: scanner.lastSeq });
            return;
          }
          ws.close(4401, 'unknown role');
          return;
        }

        if (msg.type === 'ping') {
          ws.send({ type: 'pong' });
          return;
        }
        if (role === 'scanner' && msg.type === 'scan') {
          try {
            const result = await scanner.handleScan(sessionToken, msg.code);
            const { type: _eventType, ...rest } = result;
            ws.send({ type: 'scan-result', ...rest });
          } catch (err) {
            if (err.status === 401) return ws.close(4401, 'scanner session expired');
            ws.send({ type: 'scan-result', status: 'error', error: err.message, code: msg.code ?? null });
          }
          return;
        }
        ws.send({ type: 'error', error: `Unsupported message type: ${String(msg.type)}` });
      });
    });

    // Heartbeat: ping every socket; terminate any that missed the last
    // round, and drop scanner sockets whose session expired meanwhile.
    const heartbeat = setInterval(() => {
      const all = [...posSockets];
      for (const set of scannerSockets.values()) all.push(...set);
      for (const ws of all) {
        if (ws.closed) continue;
        if (ws._scannerSessionToken && !scanner.validateSession(ws._scannerSessionToken)) {
          ws.close(4401, 'scanner session expired');
          continue;
        }
        if (!ws.isAlive) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
    }, HEARTBEAT_MS);
    heartbeat.unref?.();
    httpServer.once('close', () => clearInterval(heartbeat));

    return detach;
  }

  return { router, attachWebSocket, scanner, connectedScannerCount, posSockets, scannerSockets };
}

// The default module binds the process-wide scanner singleton, so the
// mounted router and attachWebSocket(httpServer) always share one state.
const defaultModule = createMobileScannerModule(getMobileScanner());
const { router, attachWebSocket } = defaultModule;

module.exports = { router, attachWebSocket, createMobileScannerModule, WS_PATH };
