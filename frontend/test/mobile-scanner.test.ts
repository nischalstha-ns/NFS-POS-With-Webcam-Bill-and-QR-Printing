import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SCAN_FORMATS,
  DuplicateGuard,
  shouldAcceptScan,
  reconnectBackoffMs,
  historyReducer,
  HISTORY_MAX,
  buildPairingUrl,
  isSecureForCamera,
  isHttpNonLocalhostOrigin,
  wsUrlForLocation,
  parseStoredSession,
  defaultDeviceName,
  parseScannerEvent,
  filterNewEvents,
  type ScanHistoryEntry,
  type ScannerEvent,
} from "../lib/mobileScanner.ts";

test("SCAN_FORMATS is the shop set: QR + EAN/UPC + Code128/39", () => {
  assert.deepEqual([...SCAN_FORMATS], [
    "QR_CODE",
    "EAN_13",
    "EAN_8",
    "UPC_A",
    "UPC_E",
    "CODE_128",
    "CODE_39",
  ]);
});

test("duplicate guard: same code inside cooldown is rejected, after it accepted", () => {
  const last = { code: "8901234567890", at: 1000 };
  assert.equal(shouldAcceptScan(last, "8901234567890", 1000, 1500), false);
  assert.equal(shouldAcceptScan(last, "8901234567890", 2499, 1500), false);
  assert.equal(shouldAcceptScan(last, "8901234567890", 2500, 1500), true);
});

test("duplicate guard: a different code is always accepted immediately", () => {
  const last = { code: "111", at: 1000 };
  assert.equal(shouldAcceptScan(last, "222", 1001, 1500), true);
});

test("duplicate guard: first scan, zero cooldown, blank code, whitespace", () => {
  assert.equal(shouldAcceptScan(null, "111", 0, 1500), true);
  assert.equal(shouldAcceptScan({ code: "111", at: 0 }, "111", 1, 0), true);
  assert.equal(shouldAcceptScan(null, "   ", 0, 1500), false);
  assert.equal(shouldAcceptScan({ code: "111", at: 0 }, " 111 ", 1, 1500), false);
});

test("DuplicateGuard records accepted scans and honours setCooldown/reset", () => {
  const g = new DuplicateGuard(1000);
  assert.equal(g.tryAccept("A", 0), true);
  assert.equal(g.tryAccept("A", 500), false);
  assert.equal(g.tryAccept("B", 500), true);
  assert.equal(g.tryAccept("B", 600), false);
  g.setCooldown(0);
  assert.equal(g.tryAccept("B", 601), true);
  g.setCooldown(1000);
  g.reset();
  assert.equal(g.tryAccept("B", 602), true);
});

test("reconnect backoff doubles from 500ms and caps at 15s", () => {
  assert.equal(reconnectBackoffMs(0), 500);
  assert.equal(reconnectBackoffMs(1), 1000);
  assert.equal(reconnectBackoffMs(2), 2000);
  assert.equal(reconnectBackoffMs(3), 4000);
  assert.equal(reconnectBackoffMs(4), 8000);
  assert.equal(reconnectBackoffMs(5), 15000);
  assert.equal(reconnectBackoffMs(20), 15000);
  assert.equal(reconnectBackoffMs(-3), 500);
  assert.equal(reconnectBackoffMs(2, 100, 1000), 400);
});

test("history reducer: newest first, capped at 20, clear empties", () => {
  let state: ScanHistoryEntry[] = [];
  for (let i = 0; i < 25; i++) {
    state = historyReducer(state, {
      type: "add",
      entry: { code: `C${i}`, status: "ok", at: i },
    });
  }
  assert.equal(state.length, HISTORY_MAX);
  assert.equal(state[0].code, "C24");
  assert.equal(state[HISTORY_MAX - 1].code, "C5");
  assert.deepEqual(historyReducer(state, { type: "clear" }), []);
});

test("history reducer does not mutate the previous state", () => {
  const before: ScanHistoryEntry[] = [{ code: "A", status: "ok", at: 1 }];
  const after = historyReducer(before, {
    type: "add",
    entry: { code: "B", status: "unknown", at: 2 },
  });
  assert.equal(before.length, 1);
  assert.deepEqual(after.map((e) => e.code), ["B", "A"]);
});

test("buildPairingUrl joins origin and path, tolerating slashes", () => {
  assert.equal(
    buildPairingUrl("https://192.168.1.10", "/mobile-scanner?pair=abc"),
    "https://192.168.1.10/mobile-scanner?pair=abc"
  );
  assert.equal(
    buildPairingUrl("https://192.168.1.10/", "mobile-scanner?pair=abc"),
    "https://192.168.1.10/mobile-scanner?pair=abc"
  );
  assert.equal(buildPairingUrl("", "/mobile-scanner?pair=abc"), "/mobile-scanner?pair=abc");
  // Already-absolute path from the backend wins over the chosen origin.
  assert.equal(
    buildPairingUrl("https://192.168.1.10", "https://till.local/mobile-scanner?pair=abc"),
    "https://till.local/mobile-scanner?pair=abc"
  );
});

test("isSecureForCamera: https anywhere, http only on localhost", () => {
  assert.equal(isSecureForCamera({ protocol: "https:", hostname: "192.168.1.10" }), true);
  assert.equal(isSecureForCamera({ protocol: "http:", hostname: "localhost" }), true);
  assert.equal(isSecureForCamera({ protocol: "http:", hostname: "127.0.0.1" }), true);
  assert.equal(isSecureForCamera({ protocol: "http:", hostname: "till.localhost" }), true);
  assert.equal(isSecureForCamera({ protocol: "http:", hostname: "192.168.1.10" }), false);
  assert.equal(isSecureForCamera({ protocol: "http:", hostname: "till.local" }), false);
});

test("isHttpNonLocalhostOrigin flags plain-http LAN origins only", () => {
  assert.equal(isHttpNonLocalhostOrigin("http://192.168.1.10:1994"), true);
  assert.equal(isHttpNonLocalhostOrigin("https://192.168.1.10"), false);
  assert.equal(isHttpNonLocalhostOrigin("http://localhost:1994"), false);
  assert.equal(isHttpNonLocalhostOrigin("not a url"), false);
  assert.equal(isHttpNonLocalhostOrigin(""), false);
});

test("wsUrlForLocation picks ws/wss and the scanner path", () => {
  assert.equal(
    wsUrlForLocation({ protocol: "https:", host: "192.168.1.10" }),
    "wss://192.168.1.10/api/mobile-scanner/ws"
  );
  assert.equal(
    wsUrlForLocation({ protocol: "http:", host: "localhost:1994" }),
    "ws://localhost:1994/api/mobile-scanner/ws"
  );
});

test("parseStoredSession accepts a live session, rejects expired/malformed", () => {
  const now = Date.parse("2026-12-29T00:00:00Z");
  const good = JSON.stringify({
    deviceId: "d1",
    sessionToken: "tok",
    expiresAt: "2026-12-29T12:00:00Z",
    deviceName: "Shop phone",
  });
  assert.equal(parseStoredSession(good, now)?.deviceId, "d1");
  const expired = JSON.stringify({
    deviceId: "d1",
    sessionToken: "tok",
    expiresAt: "2026-12-28T12:00:00Z",
  });
  assert.equal(parseStoredSession(expired, now), null);
  assert.equal(parseStoredSession(null, now), null);
  assert.equal(parseStoredSession("{nope", now), null);
  assert.equal(parseStoredSession(JSON.stringify({ deviceId: "d1" }), now), null);
});

test("defaultDeviceName from user agent", () => {
  assert.equal(
    defaultDeviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)"),
    "iPhone"
  );
  assert.equal(
    defaultDeviceName("Mozilla/5.0 (Linux; Android 14; SM-A145F Build/UP1A)"),
    "SM-A145F"
  );
  assert.equal(defaultDeviceName("Mozilla/5.0 (Linux; Android 14)"), "Android phone");
  assert.equal(defaultDeviceName(""), "Phone scanner");
});

test("parseScannerEvent accepts bare and wrapped events, rejects the rest", () => {
  const bare = parseScannerEvent({
    seq: 7,
    type: "scan",
    code: "123",
    deviceName: "Shop phone",
    at: "2026-12-29T00:00:00Z",
  });
  assert.equal(bare?.seq, 7);
  assert.equal(bare?.code, "123");
  const wrapped = parseScannerEvent({
    type: "event",
    event: { seq: 8, type: "scan-error", code: "999", deviceName: "P", at: "" },
  });
  assert.equal(wrapped?.type, "scan-error");
  assert.equal(parseScannerEvent({ type: "auth-ok" }), null);
  assert.equal(parseScannerEvent({ type: "scan" }), null);
  assert.equal(parseScannerEvent(null), null);
  assert.equal(parseScannerEvent("scan"), null);
});

test("filterNewEvents dedupes by seq and advances the high-water mark", () => {
  const ev = (seq: number): ScannerEvent => ({
    seq,
    type: "scan",
    code: `C${seq}`,
    deviceName: "P",
    at: "",
  });
  const { fresh, seq } = filterNewEvents([ev(3), ev(1), ev(3), ev(2), ev(5)], 2);
  assert.deepEqual(fresh.map((e) => e.seq), [3, 5]);
  assert.equal(seq, 5);
  assert.deepEqual(filterNewEvents([], 9), { fresh: [], seq: 9 });
  assert.deepEqual(filterNewEvents([ev(1)], 9), { fresh: [], seq: 9 });
});
