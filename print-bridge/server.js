'use strict';

/**
 * NFS-POS host print bridge.
 *
 * The NFS-POS backend runs in Docker and cannot see the shop device's
 * printers. This tiny zero-dependency Node service runs ON the shop device,
 * discovers the real printers (CUPS on Linux/macOS, PowerShell on Windows)
 * and submits jobs to them. No fake printers, no simulated success: if
 * discovery or submission fails, the caller gets the real error.
 *
 * Security model:
 * - Binds 127.0.0.1 only (BRIDGE_HOST override prints a loud warning).
 * - Every endpoint except GET /health requires header `x-bridge-token`,
 *   compared in constant time. Token comes from BRIDGE_TOKEN, or is
 *   generated once and persisted to .bridge-token (mode 0600) next to this
 *   file, and printed once at startup so it can be entered into NFS-POS.
 * - If an Origin header is present it must be a localhost/127.0.0.1 origin
 *   (blocks random websites from probing the bridge via the browser).
 * - JSON bodies are capped (25 MB, enough for base64 PDFs), payloads are
 *   strictly validated, printerKey must match a discovered printer, raw
 *   printing requires an explicit allowlisted language, and OS commands run
 *   via execFile with fixed argument arrays — never a shell.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const { BridgeError, badRequest } = require('./lib/errors');
const { sweepOldTempDirs } = require('./lib/temp');

const VERSION = '1.0.0';
const DEFAULT_PORT = 1995;
const DEFAULT_HOST = '127.0.0.1';
const MAX_BODY_BYTES = 25 * 1024 * 1024; // base64 PDF headroom
const RAW_LANGUAGES = Object.freeze(['escpos', 'zpl', 'tspl']);
const MEDIA_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const TOKEN_FILE = path.join(__dirname, '.bridge-token');

function isLoopbackHost(host) {
  return ['127.0.0.1', '::1', 'localhost'].includes(String(host).toLowerCase());
}

/** Constant-time token comparison (hash first so length never leaks). */
function tokenMatches(provided, expected) {
  if (typeof provided !== 'string' || !provided || typeof expected !== 'string' || !expected) {
    return false;
  }
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function isAllowedOrigin(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return isLoopbackHost(url.hostname);
}

/**
 * Resolve the bridge token: BRIDGE_TOKEN env wins; otherwise read the
 * persisted .bridge-token, generating + persisting one (0600) if absent.
 * Returns { token, source: 'env' | 'file' | 'generated' }.
 */
function resolveToken({ env = process.env, tokenFile = TOKEN_FILE } = {}) {
  if (env.BRIDGE_TOKEN) {
    if (String(env.BRIDGE_TOKEN).length < 16) {
      throw new Error('BRIDGE_TOKEN is too short; use at least 16 characters');
    }
    return { token: String(env.BRIDGE_TOKEN), source: 'env' };
  }
  try {
    const existing = fs.readFileSync(tokenFile, 'utf8').trim();
    if (existing.length >= 32) {
      try { fs.chmodSync(tokenFile, 0o600); } catch { /* best effort */ }
      return { token: existing, source: 'file' };
    }
    throw new Error(
      `${tokenFile} exists but does not contain a valid token; ` +
        'delete it to generate a fresh one',
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600, flag: 'wx' });
  try { fs.chmodSync(tokenFile, 0o600); } catch { /* best effort */ }
  return { token, source: 'generated' };
}

function defaultAdapter() {
  if (process.platform === 'win32') {
    return require('./adapters/windows').createWindowsAdapter();
  }
  if (process.platform === 'darwin') {
    return require('./adapters/macos').createMacosAdapter();
  }
  if (process.platform === 'linux') {
    return require('./adapters/linux').createLinuxAdapter();
  }
  throw new Error(
    `unsupported platform "${process.platform}": the print bridge runs on Linux, macOS or Windows ` +
      '(on Android use browser print / PDF download instead)',
  );
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function sendError(res, error) {
  if (error instanceof BridgeError) {
    sendJson(res, error.statusCode, { error: { code: error.code, message: error.message } });
  } else {
    sendJson(res, 500, {
      error: { code: 'INTERNAL', message: String((error && error.message) || error) },
    });
  }
}

function readJsonBody(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let tooLarge = Number(req.headers['content-length'] || 0) > maxBodyBytes;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBodyBytes) {
        // Keep draining (discarding) so the 413 response can still be sent;
        // memory stays bounded because nothing more is buffered.
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(new BridgeError(413, 'BODY_TOO_LARGE', `request body exceeds ${maxBodyBytes} bytes`));
        return;
      }
      if (total === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(badRequest('INVALID_JSON', 'request body must be a JSON object'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(badRequest('INVALID_JSON', 'request body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function validatePrinterKey(value) {
  if (typeof value !== 'string' || !value || value.length > 128 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw badRequest('INVALID_PRINTER_KEY', 'printerKey must be a non-empty string');
  }
  return value;
}

async function findPrinter(adapter, printerKey) {
  const printers = await adapter.listPrinters();
  const printer = printers.find((p) => p.key === printerKey);
  if (!printer) {
    throw new BridgeError(
      404,
      'PRINTER_NOT_FOUND',
      `printer "${printerKey}" is not among the printers discovered on this device`,
    );
  }
  return printer;
}

function validatePrintPayload(body) {
  const printerKey = validatePrinterKey(body.printerKey);
  const kind = body.kind;
  if (kind !== 'pdf' && kind !== 'raw') {
    throw badRequest('INVALID_KIND', 'kind must be "pdf" or "raw"');
  }

  let language = null;
  if (kind === 'raw') {
    // Raw bytes go straight to the printer firmware; only send them when the
    // caller explicitly names an allowlisted printer language.
    if (!RAW_LANGUAGES.includes(body.language)) {
      throw badRequest(
        'RAW_LANGUAGE_REQUIRED',
        `raw printing requires language to be one of: ${RAW_LANGUAGES.join(', ')}`,
      );
    }
    language = body.language;
  } else if (body.language !== undefined && body.language !== null) {
    throw badRequest('INVALID_LANGUAGE', 'language is only valid for kind "raw"');
  }

  if (typeof body.dataBase64 !== 'string' || !body.dataBase64) {
    throw badRequest('INVALID_DATA', 'dataBase64 must be a non-empty base64 string');
  }
  const compact = body.dataBase64.replace(/\s+/g, '');
  if (!BASE64_PATTERN.test(compact) || compact.length % 4 === 1) {
    throw badRequest('INVALID_DATA', 'dataBase64 is not valid base64');
  }
  const buffer = Buffer.from(compact, 'base64');
  if (buffer.length === 0) {
    throw badRequest('INVALID_DATA', 'dataBase64 decodes to zero bytes');
  }
  if (kind === 'pdf' && buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw badRequest('INVALID_DATA', 'kind "pdf" payload does not start with %PDF-');
  }

  let copies = 1;
  if (body.copies !== undefined && body.copies !== null) {
    if (!Number.isInteger(body.copies) || body.copies < 1 || body.copies > 100) {
      throw badRequest('INVALID_COPIES', 'copies must be an integer between 1 and 100');
    }
    copies = body.copies;
  }

  let media = null;
  if (body.media !== undefined && body.media !== null) {
    if (typeof body.media !== 'string' || !MEDIA_PATTERN.test(body.media)) {
      throw badRequest('INVALID_MEDIA', 'media must be a size name like "A4" or "Letter"');
    }
    if (kind === 'raw') {
      throw badRequest('INVALID_MEDIA', 'media cannot be combined with raw printing');
    }
    media = body.media;
  }

  return { printerKey, kind, language, buffer, copies, media };
}

function createBridge(options = {}) {
  const adapter = options.adapter || defaultAdapter();
  const token = options.token || resolveToken(options).token;
  const host = options.host || process.env.BRIDGE_HOST || DEFAULT_HOST;
  const port = options.port !== undefined ? options.port : Number(process.env.BRIDGE_PORT || DEFAULT_PORT);
  const maxBodyBytes = options.maxBodyBytes || MAX_BODY_BYTES;
  const logger = options.logger || console;

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid BRIDGE_PORT "${port}"`);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;

    const origin = req.headers.origin;
    if (origin !== undefined && !isAllowedOrigin(origin)) {
      sendJson(res, 403, {
        error: { code: 'ORIGIN_FORBIDDEN', message: 'only localhost origins may call the bridge' },
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { ok: true, platform: adapter.platform, version: VERSION });
      return;
    }

    if (!tokenMatches(req.headers['x-bridge-token'], token)) {
      sendJson(res, 401, {
        error: { code: 'UNAUTHORIZED', message: 'missing or wrong x-bridge-token header' },
      });
      return;
    }

    try {
      if (req.method === 'GET' && pathname === '/printers') {
        sendJson(res, 200, { printers: await adapter.listPrinters() });
        return;
      }

      if (req.method === 'POST' && pathname === '/print') {
        const payload = validatePrintPayload(await readJsonBody(req, maxBodyBytes));
        const printer = await findPrinter(adapter, payload.printerKey);
        if (
          payload.media &&
          Array.isArray(printer.capabilities.mediaSizes) &&
          printer.capabilities.mediaSizes.length > 0 &&
          !printer.capabilities.mediaSizes.includes(payload.media)
        ) {
          throw badRequest(
            'MEDIA_NOT_SUPPORTED',
            `printer "${printer.key}" does not report media "${payload.media}" ` +
              `(reported: ${printer.capabilities.mediaSizes.join(', ')})`,
          );
        }
        const result = await adapter.print({ printer, ...payload });
        sendJson(res, 200, result);
        return;
      }

      if (req.method === 'POST' && pathname === '/test') {
        const body = await readJsonBody(req, maxBodyBytes);
        const printer = await findPrinter(adapter, validatePrinterKey(body.printerKey));
        sendJson(res, 200, await adapter.test(printer));
        return;
      }

      const jobMatch = pathname.match(/^\/jobs\/([^/]+)(\/cancel)?$/);
      if (jobMatch && req.method === 'GET' && !jobMatch[2]) {
        const jobId = decodeURIComponent(jobMatch[1]);
        const printerKey = url.searchParams.get('printerKey') || undefined;
        sendJson(res, 200, await adapter.jobStatus(jobId, printerKey));
        return;
      }
      if (jobMatch && req.method === 'POST' && jobMatch[2]) {
        const jobId = decodeURIComponent(jobMatch[1]);
        const body = await readJsonBody(req, maxBodyBytes);
        const printerKey = body.printerKey || url.searchParams.get('printerKey') || undefined;
        sendJson(res, 200, await adapter.cancelJob(jobId, printerKey));
        return;
      }

      const known = ['/health', '/printers', '/print', '/test'].includes(pathname) || jobMatch;
      sendJson(res, known ? 405 : 404, {
        error: {
          code: known ? 'METHOD_NOT_ALLOWED' : 'NOT_FOUND',
          message: known ? `${req.method} is not supported for ${pathname}` : `no such endpoint: ${pathname}`,
        },
      });
    } catch (error) {
      sendError(res, error);
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      try { sendError(res, error); } catch { /* socket already gone */ }
    });
  });
  server.headersTimeout = 30000;
  server.requestTimeout = 120000;

  return {
    server,
    adapter,
    token,
    host,
    port,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          resolve(server.address());
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
    logger,
  };
}

async function main() {
  const { token, source } = resolveToken();
  const bridge = createBridge({ token });
  await sweepOldTempDirs().catch(() => 0);
  const address = await bridge.listen();
  const url = `http://${bridge.host}:${address.port}`;
  if (!isLoopbackHost(bridge.host)) {
    console.warn(
      `WARNING: BRIDGE_HOST=${bridge.host} exposes the print bridge beyond this device. ` +
        'Anyone who can reach it and learns the token can print. Prefer 127.0.0.1.',
    );
  }
  console.log(`NFS-POS print bridge v${VERSION} listening on ${url} (${bridge.adapter.platform})`);
  // Print the token only when first generated (audit 70): echoing it on
  // every start leaves a live credential in scrollback/logs forever.
  if (source === 'generated') {
    console.log(`Bridge token (generated, shown once): ${token}`);
  } else {
    console.log(`Bridge token: loaded from ${source === 'env' ? 'BRIDGE_TOKEN' : TOKEN_FILE} (not printed)`);
  }
  console.log('Enter this URL and token in NFS-POS Codes settings ' +
    '(Docker backend: use http://host.docker.internal:' + address.port + ' as the URL).');
  console.log('Keep this window open while printing. Ctrl+C stops the bridge.');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`print bridge failed to start: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  createBridge,
  resolveToken,
  tokenMatches,
  isAllowedOrigin,
  isLoopbackHost,
  validatePrintPayload,
  VERSION,
  DEFAULT_PORT,
  MAX_BODY_BYTES,
  RAW_LANGUAGES,
  TOKEN_FILE,
};
