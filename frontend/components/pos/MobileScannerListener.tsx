"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useTranslation } from "@/components/I18nProvider";
import {
  WsClient,
  filterNewEvents,
  parseScannerEvent,
  wsUrlForLocation,
  type EventsResponse,
  type ScannerEvent,
  type WsStatus,
} from "@/lib/mobileScanner";

export interface MobileScannerListenerProps {
  /** A paired phone scanned a code that matched a product. */
  onScan: (code: string, deviceName: string, event: ScannerEvent) => void;
  /** A paired phone scanned a code with no matching product. */
  onUnknown?: (code: string, deviceName: string, event: ScannerEvent) => void;
  /** Render a tiny connection dot (green = live WS, amber = polling). */
  showStatusDot?: boolean;
  onStatusChange?: (status: WsStatus) => void;
}

/**
 * Headless POS-side receiver for wireless mobile-scanner events.
 *
 * Primary transport is the WebSocket (role "pos", staff cookie auth);
 * whenever the socket is down it falls back to polling
 * GET /mobile-scanner/events?since=N once a second. Events are deduped by
 * their server seq across both transports, and a baseline fetch on mount
 * sets the high-water mark first so scans from before this screen opened
 * are never replayed into the cart.
 */
export function MobileScannerListener({
  onScan,
  onUnknown,
  showStatusDot = false,
  onStatusChange,
}: MobileScannerListenerProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<WsStatus>("connecting");

  // Latest callbacks in refs so the socket/poll effect never re-runs (and
  // never reconnects) just because the parent re-rendered.
  const onScanRef = useRef(onScan);
  const onUnknownRef = useRef(onUnknown);
  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => {
    onScanRef.current = onScan;
    onUnknownRef.current = onUnknown;
    onStatusChangeRef.current = onStatusChange;
  });

  useEffect(() => {
    let stopped = false;
    let lastSeq = 0;
    let baselined = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const dispatch = (event: ScannerEvent) => {
      if (stopped) return;
      if (event.type === "scan") onScanRef.current(event.code, event.deviceName, event);
      else onUnknownRef.current?.(event.code, event.deviceName, event);
    };

    const accept = (event: ScannerEvent) => {
      // seq 0 = unsequenced broadcast; nothing to dedupe against.
      if (event.seq > 0) {
        if (event.seq <= lastSeq) return;
        lastSeq = event.seq;
      }
      dispatch(event);
    };

    const pollOnce = async () => {
      try {
        const r = await api.get<EventsResponse>(
          `/mobile-scanner/events?since=${baselined ? lastSeq : 0}`
        );
        if (stopped) return;
        if (!baselined) {
          // First fetch only sets the high-water mark — old scans must not
          // land in a freshly opened cart.
          baselined = true;
          lastSeq = Math.max(lastSeq, r.seq ?? 0);
          return;
        }
        const { fresh, seq } = filterNewEvents(r.events ?? [], lastSeq);
        lastSeq = Math.max(lastSeq, seq, r.seq ?? 0);
        fresh.forEach(dispatch);
      } catch {
        // Backend briefly unreachable — the next tick retries; the status
        // dot already shows we are not on the live socket.
      }
    };

    const startPolling = () => {
      if (pollTimer || stopped) return;
      void pollOnce();
      pollTimer = setInterval(() => void pollOnce(), 1000);
    };
    const stopPolling = () => {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    };

    // Baseline first, then go live. Polling covers the gap if the socket
    // is slow or unavailable; once the socket opens, polling stops.
    startPolling();

    const client = new WsClient({
      url: wsUrlForLocation(window.location),
      authMessage: { type: "auth", role: "pos" },
      onEvent: (msg) => {
        const event = parseScannerEvent(msg);
        if (event) accept(event);
      },
      onStatus: (s) => {
        if (stopped) return;
        setStatus(s);
        onStatusChangeRef.current?.(s);
        if (s === "open") stopPolling();
      },
      onFallback: () => startPolling(),
    });
    client.connect();

    return () => {
      stopped = true;
      stopPolling();
      client.close();
    };
  }, []);

  if (!showStatusDot) return null;
  const live = status === "open";
  return (
    <span
      role="status"
      aria-label={live ? t("mobileScanner.connected") : t("mobileScanner.reconnecting")}
      title={live ? t("mobileScanner.connected") : t("mobileScanner.reconnecting")}
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${live ? "bg-success" : "bg-warning"}`}
    />
  );
}
