// Wireless mobile scanner — pure logic shared by the phone scanner page
// (app/mobile-scanner), the POS pairing panel (MobileScannerPanel) and the
// POS event listener (pos/MobileScannerListener). No React, no DOM access
// beyond what callers pass in, so it can be unit-tested under node --test
// (see test/mobile-scanner.test.ts).
//
// Backend contract (all under /api):
//   POST   /mobile-scanner/pairing        {maxUses?, minutes?} -> {pairToken, expiresAt, path}
//   GET    /mobile-scanner/devices        -> {devices, config}
//   DELETE /mobile-scanner/devices/:id
//   PUT    /mobile-scanner/config         {duplicateCooldownMs, ...}
//   POST   /mobile-scanner/claim          {pairToken, deviceName} -> {deviceId, sessionToken, expiresAt, config}
//   POST   /mobile-scanner/scan           header x-scanner-session, {code} -> ScanResult
//   GET    /mobile-scanner/events?since=N -> {seq, events}
//   WS     /mobile-scanner/ws             first msg {type:"auth", role:"scanner", sessionToken}
//                                         or {type:"auth", role:"pos"} (staff cookie)

import { formatMoney } from "./format.ts";

// ---------------------------------------------------------------------------
// Types mirroring the backend contract
// ---------------------------------------------------------------------------

export interface MobileScannerConfig {
  duplicateCooldownMs: number;
  sessionHours: number;
  pairingMinutes: number;
  maxUses: number;
}

export interface ScannerDevice {
  id: string;
  name: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string | null;
  connected: boolean;
}

export interface ScannedProduct {
  id: number | string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  size?: string | null;
  color?: string | null;
  price: number;
  stock?: number | null;
  imageFile?: string | null;
}

export type ScanStatus = "ok" | "unknown" | "duplicate";

export interface ScanResult {
  status: ScanStatus;
  code?: string;
  product?: ScannedProduct;
  message?: string;
}

export interface PairingResponse {
  pairToken: string;
  expiresAt: string;
  path: string;
}

export interface ClaimResponse {
  deviceId: string;
  sessionToken: string;
  expiresAt: string;
  config: MobileScannerConfig;
}

export interface DevicesResponse {
  devices: ScannerDevice[];
  config: MobileScannerConfig;
}

export interface ScannerEvent {
  seq: number;
  type: "scan" | "scan-error";
  code: string;
  deviceName: string;
  at: string;
  product?: ScannedProduct;
  message?: string;
}

export interface EventsResponse {
  seq: number;
  events: ScannerEvent[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Barcode formats the phone scanner decodes, named after @zxing/library's
 * BarcodeFormat enum members. Kept as names (not the enum) so this module
 * stays free of the zxing dependency; the scanner page maps each name to
 * BarcodeFormat[name] for DecodeHintType.POSSIBLE_FORMATS. Deliberately the
 * shop-relevant set only — a shorter format list decodes faster on cheap
 * phones, which matters more here than exotic formats.
 */
export const SCAN_FORMATS = [
  "QR_CODE",
  "EAN_13",
  "EAN_8",
  "UPC_A",
  "UPC_E",
  "CODE_128",
  "CODE_39",
] as const;

export type ScanFormatName = (typeof SCAN_FORMATS)[number];

/** Fallback until the server config arrives (claim response carries it). */
export const DEFAULT_DUPLICATE_COOLDOWN_MS = 1500;

export const HISTORY_MAX = 20;

/**
 * Storage keys (phone side + POS panel). The session token itself lives in
 * sessionStorage (audit 66 #5): it survives a reload of the scanner tab but
 * is gone when the tab closes, instead of sitting in localStorage where any
 * later visitor to the phone browser could reuse it. The device name and
 * LAN origin are not secrets and stay in localStorage.
 */
export const SESSION_STORAGE_KEY = "nfs-pos-mobile-scanner-session";
export const DEVICE_NAME_STORAGE_KEY = "nfs-pos-mobile-scanner-device-name";
export const LAN_ORIGIN_STORAGE_KEY = "nfs-pos-mobile-scanner-lan-origin";

export const MOBILE_SCANNER_WS_PATH = "/api/mobile-scanner/ws";

/** Reuse the shop money format (lib/format) for the last-scan card. */
export const formatPrice = (amount: number, symbol?: string): string =>
  formatMoney(amount, symbol);

// ---------------------------------------------------------------------------
// Duplicate guard
// ---------------------------------------------------------------------------

export interface LastScan {
  code: string;
  at: number;
}

export const normalizeCode = (code: string): string => code.trim();

/**
 * A continuous camera decode fires many times per second on the same code.
 * Accept a scan unless it is the *same* code again inside the cooldown
 * window. A different code is always accepted immediately (fast cashier
 * scanning different items), and a cooldown of 0 disables the guard.
 */
export function shouldAcceptScan(
  last: LastScan | null,
  code: string,
  now: number,
  cooldownMs: number
): boolean {
  const normalized = normalizeCode(code);
  if (!normalized) return false;
  if (!last || cooldownMs <= 0) return true;
  if (normalizeCode(last.code) !== normalized) return true;
  return now - last.at >= cooldownMs;
}

/** Stateful wrapper around shouldAcceptScan for the camera loop. */
export class DuplicateGuard {
  private last: LastScan | null = null;
  private cooldownMs: number;

  constructor(cooldownMs: number = DEFAULT_DUPLICATE_COOLDOWN_MS) {
    this.cooldownMs = cooldownMs;
  }

  setCooldown(cooldownMs: number) {
    this.cooldownMs = cooldownMs;
  }

  /** Returns true (and records the scan) when the code should be sent. */
  tryAccept(code: string, now: number = Date.now()): boolean {
    if (!shouldAcceptScan(this.last, code, now, this.cooldownMs)) return false;
    this.last = { code: normalizeCode(code), at: now };
    return true;
  }

  reset() {
    this.last = null;
  }
}

// ---------------------------------------------------------------------------
// Reconnect backoff
// ---------------------------------------------------------------------------

/**
 * Exponential backoff for WS reconnects: 500ms, 1s, 2s, 4s, … capped.
 * Deterministic (no jitter) so behaviour is predictable and testable; the
 * shop LAN has at most a handful of phones, so thundering herds are moot.
 */
export function reconnectBackoffMs(
  attempt: number,
  baseMs = 500,
  maxMs = 15_000
): number {
  const n = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * 2 ** n);
}

// ---------------------------------------------------------------------------
// Scan history (phone page, most recent first, capped)
// ---------------------------------------------------------------------------

export interface ScanHistoryEntry {
  code: string;
  status: ScanStatus | "error";
  productName?: string;
  price?: number;
  at: number;
}

export type HistoryAction =
  | { type: "add"; entry: ScanHistoryEntry }
  | { type: "clear" };

export function historyReducer(
  state: ScanHistoryEntry[],
  action: HistoryAction
): ScanHistoryEntry[] {
  switch (action.type) {
    case "add":
      return [action.entry, ...state].slice(0, HISTORY_MAX);
    case "clear":
      return [];
  }
}

// ---------------------------------------------------------------------------
// URLs / secure-context checks
// ---------------------------------------------------------------------------

/**
 * Join the POS-chosen origin (what the phone can actually reach, e.g. the
 * https LAN address via Caddy) with the pairing path from the backend.
 * Tolerates trailing/leading slashes and an already-absolute path.
 */
export function buildPairingUrl(origin: string, path: string): string {
  const p = (path || "").trim();
  if (/^https?:\/\//i.test(p)) return p;
  const o = (origin || "").trim().replace(/\/+$/, "");
  const rel = p.startsWith("/") ? p : `/${p}`;
  return o ? `${o}${rel}` : rel;
}

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return LOCAL_HOSTNAMES.has(h) || h.endsWith(".localhost");
}

/**
 * Browsers only expose getUserMedia in a secure context: https anywhere,
 * or http on localhost. A plain-http LAN address (192.168.x.x) is NOT
 * secure, so the phone camera will be blocked there.
 */
export function isSecureForCamera(loc: {
  protocol: string;
  hostname: string;
}): boolean {
  if (loc.protocol === "https:") return true;
  return loc.protocol === "http:" && isLocalHostname(loc.hostname);
}

/** True for an origin string like "http://192.168.1.10:1994" (camera blocked). */
export function isHttpNonLocalhostOrigin(origin: string): boolean {
  try {
    const u = new URL(origin.trim());
    return u.protocol === "http:" && !isLocalHostname(u.hostname);
  } catch {
    return false;
  }
}

export function wsUrlForLocation(loc: { protocol: string; host: string }): string {
  const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${loc.host}${MOBILE_SCANNER_WS_PATH}`;
}

// ---------------------------------------------------------------------------
// Stored phone session
// ---------------------------------------------------------------------------

export interface StoredSession {
  deviceId: string;
  sessionToken: string;
  expiresAt: string;
  deviceName: string;
  config?: MobileScannerConfig;
}

/** Parse a stored session; returns null when missing, malformed or expired. */
export function parseStoredSession(
  raw: string | null,
  now: number = Date.now()
): StoredSession | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<StoredSession>;
    if (!s.deviceId || !s.sessionToken || !s.expiresAt) return null;
    if (new Date(s.expiresAt).getTime() <= now) return null;
    return {
      deviceId: s.deviceId,
      sessionToken: s.sessionToken,
      expiresAt: s.expiresAt,
      deviceName: s.deviceName || "",
      config: s.config,
    };
  } catch {
    return null;
  }
}

/** Friendly default phone name from the user agent, e.g. "Android phone". */
export function defaultDeviceName(userAgent: string): string {
  const ua = userAgent || "";
  if (/iphone/i.test(ua)) return "iPhone";
  if (/ipad/i.test(ua)) return "iPad";
  if (/android/i.test(ua)) {
    // Android UAs usually carry the model: "...; SM-A145F Build/...".
    const model = ua.match(/;\s*([^;)]+?)\s+Build\//i)?.[1]?.trim();
    return model && model.length <= 40 ? model : "Android phone";
  }
  return "Phone scanner";
}

// ---------------------------------------------------------------------------
// POS event stream helpers
// ---------------------------------------------------------------------------

/**
 * Accept a broadcast event in either shape: the event itself
 * ({seq, type:"scan"|"scan-error", code, …}) or wrapped ({event: {…}}).
 * Returns null for anything else (auth acks, pings, …).
 */
export function parseScannerEvent(msg: unknown): ScannerEvent | null {
  if (!msg || typeof msg !== "object") return null;
  const m = msg as Record<string, unknown>;
  const candidate =
    m.event && typeof m.event === "object"
      ? (m.event as Record<string, unknown>)
      : m;
  if (candidate.type !== "scan" && candidate.type !== "scan-error") return null;
  if (typeof candidate.code !== "string" || !candidate.code) return null;
  return {
    seq: typeof candidate.seq === "number" ? candidate.seq : 0,
    type: candidate.type,
    code: candidate.code,
    deviceName:
      typeof candidate.deviceName === "string" ? candidate.deviceName : "",
    at: typeof candidate.at === "string" ? candidate.at : "",
    product: candidate.product as ScannedProduct | undefined,
    message: typeof candidate.message === "string" ? candidate.message : undefined,
  };
}

/**
 * Split polled events into the ones newer than lastSeq (deduped, in seq
 * order) and the new high-water mark. Events with seq 0 (unsequenced WS
 * broadcasts) are always treated as fresh by the caller, not here.
 */
export function filterNewEvents(
  events: ScannerEvent[],
  lastSeq: number
): { fresh: ScannerEvent[]; seq: number } {
  const seen = new Set<number>();
  const fresh = events
    .filter((e) => e.seq > lastSeq && !seen.has(e.seq) && seen.add(e.seq))
    .sort((a, b) => a.seq - b.seq);
  const seq = fresh.reduce((max, e) => Math.max(max, e.seq), lastSeq);
  return { fresh, seq };
}

// ---------------------------------------------------------------------------
// WebSocket client with reconnect + fallback
// ---------------------------------------------------------------------------

export type WsStatus = "connecting" | "open" | "closed";

export interface WsClientOptions {
  url: string;
  /** Sent as JSON immediately after the socket opens (the auth message). */
  authMessage: Record<string, unknown> | (() => Record<string, unknown>);
  /** Every parsed JSON message from the server. */
  onEvent: (msg: unknown) => void;
  onStatus?: (status: WsStatus) => void;
  /**
   * Called when a connection attempt fails or an open socket drops (never
   * for a deliberate close()). The phone page falls back to HTTP scans and
   * the POS listener falls back to polling /events from here.
   */
  onFallback?: (info?: { closeCode?: number }) => void;
  /** Reconnect automatically with backoff (default true). */
  reconnect?: boolean;
  /** Give up after this many consecutive failures (default: never). */
  maxReconnectAttempts?: number;
  /** Injectable for tests. */
  webSocketImpl?: typeof WebSocket;
}

export class WsClient {
  private opts: WsClientOptions;
  private ws: WebSocket | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closedByUser = false;
  status: WsStatus = "closed";

  constructor(opts: WsClientOptions) {
    this.opts = opts;
  }

  connect() {
    this.closedByUser = false;
    this.open();
  }

  /** Drop the current socket (if any) and reconnect immediately. */
  reconnectNow() {
    this.attempt = 0;
    this.clearTimer();
    this.teardownSocket();
    this.closedByUser = false;
    this.open();
  }

  /** Send a scan over the socket. False when not open — caller falls back. */
  sendScan(code: string): boolean {
    return this.send({ type: "scan", code });
  }

  send(msg: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== 1 /* OPEN */) return false;
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  close() {
    this.closedByUser = true;
    this.clearTimer();
    this.teardownSocket();
    this.setStatus("closed");
  }

  private setStatus(status: WsStatus) {
    if (this.status === status) return;
    this.status = status;
    this.opts.onStatus?.(status);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private teardownSocket() {
    if (!this.ws) return;
    const ws = this.ws;
    this.ws = null;
    ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
    try {
      ws.close();
    } catch {
      // already gone
    }
  }

  private open() {
    const Impl = this.opts.webSocketImpl ?? globalThis.WebSocket;
    if (!Impl) {
      this.opts.onFallback?.();
      return;
    }
    this.setStatus("connecting");
    let ws: WebSocket;
    try {
      ws = new Impl(this.opts.url);
    } catch {
      this.handleDrop();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      const auth =
        typeof this.opts.authMessage === "function"
          ? this.opts.authMessage()
          : this.opts.authMessage;
      try {
        ws.send(JSON.stringify(auth));
      } catch {
        // onclose/onerror will drive the fallback + reconnect path
      }
      this.setStatus("open");
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws) return;
      try {
        this.opts.onEvent(JSON.parse(String(ev.data)));
      } catch {
        // non-JSON frame — ignore
      }
    };
    ws.onerror = () => {
      // Browsers always follow onerror with onclose; let onclose handle it.
    };
    ws.onclose = (ev: CloseEvent) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.handleDrop(ev.code);
    };
  }

  private handleDrop(closeCode?: number) {
    this.setStatus("closed");
    if (this.closedByUser) return;
    this.opts.onFallback?.({ closeCode });
    if (this.opts.reconnect === false) return;
    const max = this.opts.maxReconnectAttempts;
    if (max !== undefined && this.attempt >= max) return;
    const delay = reconnectBackoffMs(this.attempt);
    this.attempt += 1;
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.closedByUser) this.open();
    }, delay);
  }
}
