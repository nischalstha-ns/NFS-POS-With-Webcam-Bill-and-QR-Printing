// Dependency-free RFC 6455 WebSocket server helpers.
//
// The POS backend deliberately avoids a `ws` dependency: the mobile-scanner
// channel only needs small JSON text messages, ping/pong heartbeat and a
// clean close. This module implements exactly that subset, correctly:
//
//   - HTTP Upgrade handshake (Sec-WebSocket-Accept via SHA-1 + the RFC GUID)
//   - frame encode (server frames unmasked; optional masking for tests /
//     client-side use in the test suite)
//   - incremental frame parser for masked client frames, including
//     fragmented messages, interleaved control frames (ping/pong/close),
//     16/64-bit payload lengths and a hard max-payload cap
//   - a socket wrapper with send()/ping()/close() and `isAlive` heartbeat
//     support (caller flips isAlive=false, pings, terminates if still false)
//
// Protocol violations raise errors carrying a WebSocket close `code`
// (1002 protocol error, 1009 message too big); the wrapper turns those
// into a close frame instead of crashing the process.
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { originAllowed } = require('./csrf');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const DEFAULT_MAX_PAYLOAD = 64 * 1024; // scan messages are tiny JSON

const OPCODES = { CONTINUATION: 0x0, TEXT: 0x1, BINARY: 0x2, CLOSE: 0x8, PING: 0x9, PONG: 0xa };

function protocolError(message, code = 1002) {
  return Object.assign(new Error(message), { code });
}

function acceptKey(key) {
  return crypto.createHash('sha1').update(String(key) + WS_GUID).digest('base64');
}

// Encode one frame. `data` may be a string, Buffer, or any JSON-serialisable
// object (objects are sent as JSON text). Server frames MUST NOT be masked
// (RFC 6455 §5.1); pass `mask` (true for a random key, or a 4-byte Buffer)
// only when acting as a client, e.g. in tests.
function encodeFrame(data, { opcode, fin = true, mask = false } = {}) {
  let payload;
  if (Buffer.isBuffer(data)) payload = data;
  else if (typeof data === 'string') payload = Buffer.from(data, 'utf8');
  else if (data == null) payload = Buffer.alloc(0);
  else payload = Buffer.from(JSON.stringify(data), 'utf8');
  const op = opcode ?? (Buffer.isBuffer(data) ? OPCODES.BINARY : OPCODES.TEXT);

  const maskKey = mask ? (Buffer.isBuffer(mask) ? mask : crypto.randomBytes(4)) : null;
  if (maskKey && maskKey.length !== 4) throw new Error('mask must be a 4-byte Buffer');

  const len = payload.length;
  let headerLen = 2;
  if (len >= 65536) headerLen += 8;
  else if (len >= 126) headerLen += 2;
  if (maskKey) headerLen += 4;

  const frame = Buffer.alloc(headerLen + len);
  frame[0] = (fin ? 0x80 : 0x00) | (op & 0x0f);
  let offset = 2;
  const maskBit = maskKey ? 0x80 : 0x00;
  if (len < 126) {
    frame[1] = maskBit | len;
  } else if (len < 65536) {
    frame[1] = maskBit | 126;
    frame.writeUInt16BE(len, offset);
    offset += 2;
  } else {
    frame[1] = maskBit | 127;
    frame.writeBigUInt64BE(BigInt(len), offset);
    offset += 8;
  }
  if (maskKey) {
    maskKey.copy(frame, offset);
    offset += 4;
    for (let i = 0; i < len; i++) frame[offset + i] = payload[i] ^ maskKey[i & 3];
  } else {
    payload.copy(frame, offset);
  }
  return frame;
}

// Decode a single frame from the front of `buffer`.
// Returns { fin, opcode, payload, masked, bytesConsumed }, or null when the
// buffer does not yet hold a complete frame. Throws (with `.code`) on
// protocol violations and on payloads over `maxPayload` — the oversize
// check happens as soon as the length header is readable, before the whole
// payload has arrived, so a hostile peer cannot make us buffer unboundedly.
function decodeFrame(buffer, { maxPayload = DEFAULT_MAX_PAYLOAD, requireMask = true } = {}) {
  if (buffer.length < 2) return null;
  const b0 = buffer[0];
  const b1 = buffer[1];
  const fin = (b0 & 0x80) !== 0;
  const rsv = b0 & 0x70;
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let len = b1 & 0x7f;

  if (rsv !== 0) throw protocolError('RSV bits set without a negotiated extension');
  if (!Object.values(OPCODES).includes(opcode)) throw protocolError(`Unknown opcode ${opcode}`);
  if (requireMask && !masked) throw protocolError('Client frames must be masked');

  const isControl = opcode >= 0x8;
  if (isControl && !fin) throw protocolError('Control frames must not be fragmented');

  let offset = 2;
  if (len === 126) {
    if (buffer.length < offset + 2) return null;
    len = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (len === 127) {
    if (buffer.length < offset + 8) return null;
    const bigLen = buffer.readBigUInt64BE(offset);
    offset += 8;
    if (bigLen > BigInt(maxPayload)) throw protocolError('Message too big', 1009);
    len = Number(bigLen);
  }
  if (isControl && len > 125) throw protocolError('Control frame payload too large');
  if (len > maxPayload) throw protocolError('Message too big', 1009);

  let maskKey = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    maskKey = buffer.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buffer.length < offset + len) return null;

  // Copy out of the shared receive buffer so callers can retain the payload.
  const payload = Buffer.from(buffer.subarray(offset, offset + len));
  if (maskKey) for (let i = 0; i < len; i++) payload[i] ^= maskKey[i & 3];
  return { fin, opcode, payload, masked, bytesConsumed: offset + len };
}

// Incremental parser: feed socket chunks, get back complete events.
//   { type: 'message', opcode, data: Buffer, text: string|null }
//   { type: 'ping' | 'pong', data: Buffer }
//   { type: 'close', code, reason }
// Fragmented data messages are reassembled (control frames may interleave,
// per RFC 6455 §5.4). The reassembled message is also capped at maxPayload.
class FrameParser {
  constructor({ maxPayload = DEFAULT_MAX_PAYLOAD, requireMask = true } = {}) {
    this.maxPayload = maxPayload;
    this.requireMask = requireMask;
    this.buffer = Buffer.alloc(0);
    this.fragmentOpcode = null; // opcode of the fragmented message in flight
    this.fragments = [];
    this.fragmentBytes = 0;
  }

  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : Buffer.from(chunk);
    const events = [];
    for (;;) {
      const frame = decodeFrame(this.buffer, { maxPayload: this.maxPayload, requireMask: this.requireMask });
      if (!frame) break;
      this.buffer = this.buffer.subarray(frame.bytesConsumed);
      const event = this.handleFrame(frame);
      if (event) events.push(event);
    }
    return events;
  }

  handleFrame({ fin, opcode, payload }) {
    switch (opcode) {
      case OPCODES.PING:
        return { type: 'ping', data: payload };
      case OPCODES.PONG:
        return { type: 'pong', data: payload };
      case OPCODES.CLOSE: {
        if (payload.length === 1) throw protocolError('Close frame with 1-byte payload');
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
        return { type: 'close', code, reason };
      }
      case OPCODES.TEXT:
      case OPCODES.BINARY: {
        if (this.fragmentOpcode !== null) throw protocolError('New message started before fragmented message finished');
        if (fin) return messageEvent(opcode, payload);
        this.fragmentOpcode = opcode;
        this.fragments = [payload];
        this.fragmentBytes = payload.length;
        return null;
      }
      case OPCODES.CONTINUATION: {
        if (this.fragmentOpcode === null) throw protocolError('Continuation frame without a fragmented message');
        this.fragments.push(payload);
        this.fragmentBytes += payload.length;
        if (this.fragmentBytes > this.maxPayload) throw protocolError('Message too big', 1009);
        if (!fin) return null;
        const data = Buffer.concat(this.fragments, this.fragmentBytes);
        const op = this.fragmentOpcode;
        this.fragmentOpcode = null;
        this.fragments = [];
        this.fragmentBytes = 0;
        return messageEvent(op, data);
      }
      default:
        throw protocolError(`Unknown opcode ${opcode}`);
    }
  }
}

function messageEvent(opcode, data) {
  return { type: 'message', opcode, data, text: opcode === OPCODES.TEXT ? data.toString('utf8') : null };
}

// One live WebSocket connection. Events:
//   'message' (string for text frames, Buffer for binary)
//   'pong'    (Buffer) — also flips isAlive back to true
//   'close'   (code, reason)
// Heartbeat pattern: every interval, `if (!ws.isAlive) ws.terminate();
// else { ws.isAlive = false; ws.ping(); }`.
class WsConnection extends EventEmitter {
  constructor(socket, { maxPayload = DEFAULT_MAX_PAYLOAD } = {}) {
    super();
    this.socket = socket;
    this.isAlive = true;
    this.closed = false;
    this.closeCode = null;
    this.parser = new FrameParser({ maxPayload, requireMask: true });
    this.sentClose = false;

    socket.on('data', (chunk) => this.onData(chunk));
    socket.on('error', () => this.finish(1006, 'socket error'));
    socket.on('close', () => this.finish(this.closeCode ?? 1006, ''));
    socket.setNoDelay?.(true);
  }

  onData(chunk) {
    let events;
    try {
      events = this.parser.push(chunk);
    } catch (err) {
      this.close(err.code || 1002, err.message);
      return;
    }
    for (const event of events) {
      if (event.type === 'message') {
        this.isAlive = true;
        this.emit('message', event.opcode === OPCODES.TEXT ? event.text : event.data);
      } else if (event.type === 'ping') {
        this.isAlive = true;
        this.writeFrame(encodeFrame(event.data, { opcode: OPCODES.PONG }));
        this.emit('ping', event.data);
      } else if (event.type === 'pong') {
        this.isAlive = true;
        this.emit('pong', event.data);
      } else if (event.type === 'close') {
        this.closeCode = event.code;
        // Echo the close frame (unless we initiated), then end the socket.
        if (!this.sentClose) {
          this.sentClose = true;
          this.writeFrame(encodeFrame(closePayload(event.code === 1005 ? 1000 : event.code, ''), { opcode: OPCODES.CLOSE }));
        }
        this.socket.end();
        this.finish(event.code, event.reason);
      }
    }
  }

  writeFrame(frame) {
    if (this.socket.destroyed || !this.socket.writable) return false;
    try {
      return this.socket.write(frame);
    } catch {
      return false;
    }
  }

  // Send a string, Buffer, or JSON-serialisable object (as JSON text).
  send(data) {
    if (this.closed) return false;
    return this.writeFrame(encodeFrame(data));
  }

  ping(data = Buffer.alloc(0)) {
    if (this.closed) return false;
    return this.writeFrame(encodeFrame(data, { opcode: OPCODES.PING }));
  }

  // Graceful close: send a close frame and end the socket. A short grace
  // timer destroys the socket if the peer never finishes the handshake.
  close(code = 1000, reason = '') {
    if (this.closed) return;
    this.closeCode = code;
    if (!this.sentClose) {
      this.sentClose = true;
      this.writeFrame(encodeFrame(closePayload(code, reason), { opcode: OPCODES.CLOSE }));
    }
    this.socket.end();
    const timer = setTimeout(() => this.socket.destroy(), 1000);
    timer.unref?.();
    this.finish(code, reason);
  }

  // Immediate teardown (dead heartbeat, revoked device, shutdown).
  terminate() {
    this.socket.destroy();
    this.finish(this.closeCode ?? 1006, 'terminated');
  }

  finish(code, reason) {
    if (this.closed) return;
    this.closed = true;
    this.isAlive = false;
    this.emit('close', code, reason);
  }
}

function closePayload(code, reason) {
  const reasonBuf = Buffer.from(String(reason || '').slice(0, 100), 'utf8');
  const payload = Buffer.alloc(2 + reasonBuf.length);
  payload.writeUInt16BE(code, 0);
  reasonBuf.copy(payload, 2);
  return payload;
}

function headerHasToken(value, token) {
  return String(value || '')
    .toLowerCase()
    .split(',')
    .map((s) => s.trim())
    .includes(token);
}

// Attach a WebSocket endpoint to an http.Server. Only upgrades whose URL
// pathname exactly matches `path` are handled; other upgrade requests are
// left for other listeners, or destroyed when this is the only one (so the
// socket never hangs). `onConnection(ws, req)` receives the wrapper.
// Connection caps: a single shop needs a handful of POS tabs + scanner
// phones. Without a cap, anyone on the LAN could hold unbounded sockets
// (each with heartbeat timers) and exhaust the till. Env-tunable for
// bigger installs; per-IP cap stops one device monopolising the total.
const DEFAULT_MAX_CONNECTIONS = 64;
const DEFAULT_MAX_PER_IP = 16;

function attachUpgrade(httpServer, path, onConnection, { maxPayload = DEFAULT_MAX_PAYLOAD, maxConnections, maxPerIp, frontendOrigin } = {}) {
  const capTotal = maxConnections ?? (Number(process.env.WS_MAX_CONNECTIONS) || DEFAULT_MAX_CONNECTIONS);
  const capPerIp = maxPerIp ?? (Number(process.env.WS_MAX_PER_IP) || DEFAULT_MAX_PER_IP);
  const live = new Set();
  const liveByIp = new Map();
  const handler = (req, socket, head) => {
    let pathname;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      pathname = null;
    }
    if (pathname !== path) {
      if (httpServer.listenerCount('upgrade') <= 1) socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    const valid =
      req.method === 'GET' &&
      headerHasToken(req.headers.upgrade, 'websocket') &&
      headerHasToken(req.headers.connection, 'upgrade') &&
      typeof key === 'string' &&
      key.length > 0 &&
      String(req.headers['sec-websocket-version']) === '13';
    if (!valid) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    // Cross-site WebSocket hijacking: the POS role authenticates with the
    // session cookie, which a foreign page's WebSocket would also carry.
    // Browsers always send Origin on WS handshakes and cannot forge it;
    // a mismatch with Host/X-Forwarded-Host/FRONTEND_ORIGIN is refused.
    // No Origin (native/test clients) passes — they hold no ambient cookie.
    if (!originAllowed(req.headers, frontendOrigin ?? process.env.FRONTEND_ORIGIN)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const ip = socket.remoteAddress || 'unknown';
    if (live.size >= capTotal || (liveByIp.get(ip) || 0) >= capPerIp) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n` +
        '\r\n'
    );

    const ws = new WsConnection(socket, { maxPayload });
    live.add(ws);
    liveByIp.set(ip, (liveByIp.get(ip) || 0) + 1);
    ws.on('close', () => {
      live.delete(ws);
      const n = (liveByIp.get(ip) || 1) - 1;
      if (n <= 0) liveByIp.delete(ip);
      else liveByIp.set(ip, n);
    });
    try {
      onConnection(ws, req);
    } catch (err) {
      console.error('websocket onConnection failed:', err);
      ws.close(1011, 'internal error');
      return;
    }
    // Any bytes the HTTP parser already read past the headers are the
    // start of the first frame(s).
    if (head && head.length) ws.onData(head);
  };
  httpServer.on('upgrade', handler);
  return () => httpServer.off('upgrade', handler);
}

module.exports = {
  acceptKey,
  encodeFrame,
  decodeFrame,
  FrameParser,
  WsConnection,
  attachUpgrade,
  OPCODES,
  DEFAULT_MAX_PAYLOAD,
};
