"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import type { IScannerControls } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import {
  Flashlight,
  FlashlightOff,
  Keyboard,
  Pause,
  Play,
  RefreshCw,
  ScanBarcode,
  SwitchCamera,
  Unplug,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/components/I18nProvider";
import type { TranslationKey } from "@/lib/i18n";
import { api, ApiError, describeApiError } from "@/lib/api";
import { productImageSrc } from "@/lib/productImage";
import { playScanFeedback } from "@/lib/paymentSound";
import {
  DEFAULT_DUPLICATE_COOLDOWN_MS,
  DEVICE_NAME_STORAGE_KEY,
  DuplicateGuard,
  SCAN_FORMATS,
  SESSION_STORAGE_KEY,
  WsClient,
  defaultDeviceName,
  formatPrice,
  historyReducer,
  isSecureForCamera,
  normalizeCode,
  parseStoredSession,
  wsUrlForLocation,
  type ClaimResponse,
  type ScanHistoryEntry,
  type ScanResult,
  type StoredSession,
  type WsStatus,
} from "@/lib/mobileScanner";

// Standalone phone page (outside the (app) staff shell): a paired phone
// becomes a wireless barcode scanner for the till. Pairing arrives as
// /mobile-scanner?pair=<token> from the POS pairing QR; the claimed session
// is kept in sessionStorage so the phone stays paired while the scanner
// tab stays open (reload-safe), and the token is gone when the tab closes. NOTE: this path must be added to lib/publicPaths.ts
// (parent integration) so AuthGate lets it render without a staff login.

// Shop formats only (see SCAN_FORMATS) + TRY_HARDER. Unlike the till's
// CameraScannerModal — which deliberately accepts every format — a phone
// decoding continuously benefits from the shorter list: faster per frame on
// cheap hardware, and these are the formats shop stock actually carries.
const SCAN_HINTS = new Map<DecodeHintType, unknown>([
  [DecodeHintType.POSSIBLE_FORMATS, SCAN_FORMATS.map((name) => BarcodeFormat[name])],
  [DecodeHintType.TRY_HARDER, true],
]);

type Phase = "loading" | "claim" | "needPair" | "ready" | "expired";
type CameraStatus = "off" | "starting" | "scanning" | "error";

interface LastResult {
  code: string;
  status: ScanResult["status"] | "error";
  product?: ScanResult["product"];
  message?: string;
  at: number;
}

function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // unsupported — beep + on-screen card still confirm the scan
  }
}

export default function MobileScannerPage() {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>("loading");
  const [pairToken, setPairToken] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState("");
  const [session, setSession] = useState<StoredSession | null>(null);
  const [secure, setSecure] = useState<boolean | null>(null);
  const [wsStatus, setWsStatus] = useState<WsStatus>("closed");
  const [paused, setPaused] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>("off");
  const [cameraError, setCameraError] = useState<TranslationKey | "">("");
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraDeviceId, setCameraDeviceId] = useState("");
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [lastResult, setLastResult] = useState<LastResult | null>(null);
  const [history, dispatchHistory] = useReducer(historyReducer, [] as ScanHistoryEntry[]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const wsRef = useRef<WsClient | null>(null);
  const sessionRef = useRef<StoredSession | null>(null);
  const guardRef = useRef(new DuplicateGuard(DEFAULT_DUPLICATE_COOLDOWN_MS));
  const pendingCodesRef = useRef<string[]>([]);
  const wasRunningRef = useRef(false);

  const cooldownMs =
    session?.config?.duplicateCooldownMs ?? DEFAULT_DUPLICATE_COOLDOWN_MS;

  useEffect(() => {
    guardRef.current.setCooldown(cooldownMs);
  }, [cooldownMs]);

  const expireSession = useCallback(() => {
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(SESSION_STORAGE_KEY); // legacy pre-sessionStorage copy
    } catch {
      // ignore
    }
    wsRef.current?.close();
    wsRef.current = null;
    sessionRef.current = null;
    setSession(null);
    setWsStatus("closed");
    setPhase("expired");
  }, []);

  const recordResult = useCallback((code: string, result: ScanResult) => {
    setLastResult({
      code,
      status: result.status,
      product: result.product,
      message: result.message,
      at: Date.now(),
    });
    dispatchHistory({
      type: "add",
      entry: {
        code,
        status: result.status,
        productName: result.product?.name,
        price: result.product?.price,
        at: Date.now(),
      },
    });
    if (result.status === "ok") {
      playScanFeedback(true);
      vibrate(60);
    } else if (result.status === "unknown") {
      playScanFeedback(false);
      vibrate([80, 40, 80]);
    }
    // "duplicate" is silent: the camera re-reading the same code is normal.
  }, []);

  const recordError = useCallback(
    (code: string) => {
      setLastResult({ code, status: "error", at: Date.now() });
      dispatchHistory({ type: "add", entry: { code, status: "error", at: Date.now() } });
      playScanFeedback(false);
      vibrate([80, 40, 80]);
    },
    []
  );

  // HTTP fallback when the socket is down. Direct fetch (not lib/api) because
  // the scan endpoint authenticates with the x-scanner-session header, which
  // api.post cannot set.
  const sendScanHttp = useCallback(
    async (code: string) => {
      const s = sessionRef.current;
      if (!s) return;
      try {
        const res = await fetch("/api/mobile-scanner/scan", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-scanner-session": s.sessionToken,
          },
          body: JSON.stringify({ code }),
          signal: AbortSignal.timeout(10_000),
        });
        if (res.status === 401 || res.status === 403) {
          expireSession();
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        recordResult(code, (await res.json()) as ScanResult);
      } catch {
        recordError(code);
      }
    },
    [expireSession, recordError, recordResult]
  );

  const sendScan = useCallback(
    (code: string) => {
      const normalized = normalizeCode(code);
      if (!normalized || !sessionRef.current) return;
      if (wsRef.current?.sendScan(normalized)) {
        pendingCodesRef.current.push(normalized);
      } else {
        void sendScanHttp(normalized);
      }
    },
    [sendScanHttp]
  );

  const connectWs = useCallback(
    (s: StoredSession) => {
      wsRef.current?.close();
      const client = new WsClient({
        url: wsUrlForLocation(window.location),
        authMessage: { type: "auth", role: "scanner", sessionToken: s.sessionToken },
        onEvent: (msg) => {
          const m = msg as {
            type?: string;
            status?: ScanResult["status"] | number;
            code?: string;
            product?: ScanResult["product"];
            message?: string;
          };
          if (m.type === "scan-result" && typeof m.status === "string") {
            const code = m.code ?? pendingCodesRef.current.shift() ?? "";
            if (m.code) {
              const i = pendingCodesRef.current.indexOf(m.code);
              if (i >= 0) pendingCodesRef.current.splice(i, 1);
            }
            recordResult(code, {
              status: m.status as ScanResult["status"],
              product: m.product,
              message: m.message,
            });
          } else if (
            m.type === "revoked" ||
            m.type === "session-expired" ||
            ((m.type === "error" || m.type === "auth-error") &&
              (m.status === 401 || m.status === 403))
          ) {
            expireSession();
          }
        },
        onStatus: setWsStatus,
        onFallback: (info) => {
          // 4401/4403 = server rejected/expired the session token.
          if (info?.closeCode === 4401 || info?.closeCode === 4403) expireSession();
        },
      });
      wsRef.current = client;
      client.connect();
    },
    [expireSession, recordResult]
  );

  const startSession = useCallback(
    (s: StoredSession) => {
      sessionRef.current = s;
      setSession(s);
      setPhase("ready");
      connectWs(s);
    },
    [connectWs]
  );

  // Initial state: pairing link, stored session, or neither.
  useEffect(() => {
    queueMicrotask(() => setSecure(isSecureForCamera(window.location)));
    const pair = new URLSearchParams(window.location.search).get("pair") || "";
    let storedName = "";
    try {
      storedName = localStorage.getItem(DEVICE_NAME_STORAGE_KEY) || "";
    } catch {
      // ignore
    }
    const initialName = storedName || defaultDeviceName(navigator.userAgent);

    if (pair) {
      queueMicrotask(() => {
        setDeviceName(initialName);
        setPairToken(pair);
        setPhase("claim");
      });
      return;
    }
    let stored: StoredSession | null = null;
    try {
      stored = parseStoredSession(sessionStorage.getItem(SESSION_STORAGE_KEY));
      if (!stored) {
        // Migrate a legacy localStorage session once, then remove it there.
        const legacy = localStorage.getItem(SESSION_STORAGE_KEY);
        stored = parseStoredSession(legacy);
        if (stored && legacy) sessionStorage.setItem(SESSION_STORAGE_KEY, legacy);
        localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
    queueMicrotask(() => {
      setDeviceName(initialName);
      if (stored) startSession(stored);
      else setPhase("needPair");
    });
    // Run once on mount; startSession is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Session expiry while the page stays open.
  useEffect(() => {
    if (!session) return;
    const msLeft = new Date(session.expiresAt).getTime() - Date.now();
    if (msLeft <= 0) {
      queueMicrotask(expireSession);
      return;
    }
    const timer = setTimeout(expireSession, msLeft);
    return () => clearTimeout(timer);
  }, [session, expireSession]);

  useEffect(() => () => wsRef.current?.close(), []);

  async function claim() {
    const name = deviceName.trim() || defaultDeviceName(navigator.userAgent);
    setClaimBusy(true);
    setClaimError("");
    try {
      const r = await api.post<ClaimResponse>("/mobile-scanner/claim", {
        pairToken,
        deviceName: name,
      });
      const s: StoredSession = {
        deviceId: r.deviceId,
        sessionToken: r.sessionToken,
        expiresAt: r.expiresAt,
        deviceName: name,
        config: r.config,
      };
      try {
        sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(s));
        localStorage.removeItem(SESSION_STORAGE_KEY);
        localStorage.setItem(DEVICE_NAME_STORAGE_KEY, name);
      } catch {
        // Session still works until the page is closed.
      }
      // Drop the one-time pairing token from the URL so a reload or a
      // shared screenshot cannot replay it.
      window.history.replaceState(null, "", window.location.pathname);
      setPairToken("");
      startSession(s);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      setClaimError(
        status === 401 || status === 403 || status === 404 || status === 410
          ? t("mobileScanner.claimFailed")
          : describeApiError(e, t("mobileScanner.claimFailed"))
      );
    } finally {
      setClaimBusy(false);
    }
  }

  function disconnect() {
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      localStorage.removeItem(SESSION_STORAGE_KEY); // legacy pre-sessionStorage copy
    } catch {
      // ignore
    }
    wsRef.current?.close();
    wsRef.current = null;
    sessionRef.current = null;
    setSession(null);
    setWsStatus("closed");
    setLastResult(null);
    dispatchHistory({ type: "clear" });
    setPhase("needPair");
  }

  // Camera lifecycle: runs while ready + not paused + secure context.
  // Pause (button or tab hidden) fully stops the stream so the camera
  // indicator light goes off and the battery is spared.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (phase !== "ready" || paused || secure !== true || !videoEl) {
      if (phase !== "ready" || paused) {
        queueMicrotask(() => setCameraStatus("off"));
      }
      return;
    }
    let cancelled = false;
    const reader = new BrowserMultiFormatReader(SCAN_HINTS);
    queueMicrotask(() => {
      if (cancelled) return;
      setCameraStatus("starting");
      setCameraError("");
      setTorchOn(false);
      setTorchSupported(false);
    });

    // Rear camera by default, 1280x720 ideal: enough pixels for small
    // barcodes without the decode cost of 1080p+ on cheap phones.
    const video: MediaTrackConstraints = cameraDeviceId
      ? { deviceId: { exact: cameraDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        };

    reader
      .decodeFromConstraints({ video }, videoEl, (result) => {
        if (cancelled || !result) return;
        const code = result.getText();
        if (guardRef.current.tryAccept(code)) sendScan(code);
      })
      .then((controls) => {
        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setCameraStatus("scanning");
        // Continuous focus, best-effort (same trick as CameraScannerModal).
        try {
          controls.streamVideoConstraintsApply?.({
            advanced: [{ focusMode: "continuous" }],
          } as unknown as MediaTrackConstraints);
        } catch {
          // unsupported — nothing to do
        }
        const track = (videoEl.srcObject as MediaStream | null)
          ?.getVideoTracks?.()[0];
        const caps = track?.getCapabilities?.() as
          | (MediaTrackCapabilities & { torch?: boolean })
          | undefined;
        setTorchSupported(!!caps?.torch || !!controls.switchTorch);
        navigator.mediaDevices
          ?.enumerateDevices()
          .then((all) => {
            if (!cancelled) {
              setCameraDevices(all.filter((d) => d.kind === "videoinput"));
            }
          })
          .catch(() => {});
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : "";
        setCameraError(
          name === "NotAllowedError" || name === "PermissionDeniedError"
            ? "mobileScanner.cameraDenied"
            : "mobileScanner.cameraError"
        );
        setCameraStatus("error");
      });

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
      const stream = videoEl.srcObject as MediaStream | null;
      stream?.getTracks().forEach((track) => track.stop());
      videoEl.srcObject = null;
    };
  }, [phase, paused, secure, facingMode, cameraDeviceId, sendScan]);

  // Hide tab / lock phone -> stop the camera; come back -> resume if it was on.
  useEffect(() => {
    function onVisibility() {
      if (document.visibilityState === "hidden") {
        wasRunningRef.current = phase === "ready" && !paused;
        if (wasRunningRef.current) setPaused(true);
      } else if (wasRunningRef.current) {
        wasRunningRef.current = false;
        setPaused(false);
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [phase, paused]);

  async function toggleTorch() {
    const next = !torchOn;
    const track = (videoRef.current?.srcObject as MediaStream | null)
      ?.getVideoTracks?.()[0];
    try {
      if (track) {
        await track.applyConstraints({
          advanced: [{ torch: next }],
        } as unknown as MediaTrackConstraints);
      } else if (controlsRef.current?.switchTorch) {
        await controlsRef.current.switchTorch(next);
      } else {
        return;
      }
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }

  function submitManual() {
    const code = normalizeCode(manualCode);
    if (!code) return;
    setManualCode("");
    guardRef.current.tryAccept(code); // keep camera dedupe in sync
    sendScan(code);
  }

  const connected = wsStatus === "open";
  const lastImage = lastResult?.product
    ? productImageSrc(lastResult.product.imageFile)
    : null;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 bg-background px-4 py-5 text-foreground">
      <header className="flex items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <ScanBarcode className="h-6 w-6 text-brand" aria-hidden="true" />
          {t("mobileScanner.title")}
        </h1>
        {phase === "ready" && (
          <span
            role="status"
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${
              connected
                ? "bg-success-soft text-success"
                : "bg-warning-soft text-foreground"
            }`}
          >
            {connected ? (
              <Wifi className="h-4 w-4" aria-hidden="true" />
            ) : (
              <WifiOff className="h-4 w-4" aria-hidden="true" />
            )}
            {connected
              ? t("mobileScanner.connected")
              : t("mobileScanner.reconnecting")}
          </span>
        )}
      </header>

      {secure === false && (
        <p role="alert" className="rounded-xl bg-warning-soft px-4 py-3 text-base">
          {t("mobileScanner.httpsWarning")}
        </p>
      )}

      {phase === "loading" && (
        <p className="py-10 text-center text-base text-foreground-muted">
          {t("mobileScanner.connecting")}
        </p>
      )}

      {phase === "needPair" && (
        <section className="rounded-2xl border border-border bg-surface p-5 text-center">
          <h2 className="text-lg font-semibold">{t("mobileScanner.needPairTitle")}</h2>
          <p className="mt-2 text-base text-foreground-muted">
            {t("mobileScanner.needPairBody")}
          </p>
        </section>
      )}

      {phase === "expired" && (
        <section className="rounded-2xl border border-border bg-surface p-5 text-center">
          <h2 className="text-lg font-semibold">{t("mobileScanner.expiredTitle")}</h2>
          <p className="mt-2 text-base text-foreground-muted">
            {t("mobileScanner.expiredBody")}
          </p>
        </section>
      )}

      {phase === "claim" && (
        <section className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5">
          <div>
            <h2 className="text-lg font-semibold">{t("mobileScanner.claimTitle")}</h2>
            <p className="mt-1 text-base text-foreground-muted">
              {t("mobileScanner.claimIntro")}
            </p>
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t("mobileScanner.deviceName")}
            <input
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder={t("mobileScanner.deviceNamePlaceholder")}
              autoComplete="off"
              className="min-h-14 rounded-xl border border-border bg-background px-4 py-3 text-lg"
            />
          </label>
          {claimError && (
            <p role="alert" className="text-base text-danger">
              {claimError}
            </p>
          )}
          <Button
            type="button"
            onClick={claim}
            disabled={claimBusy}
            className="min-h-14 text-lg"
          >
            {claimBusy ? t("mobileScanner.connecting") : t("mobileScanner.connect")}
          </Button>
        </section>
      )}

      {phase === "ready" && (
        <>
          {/* Camera (hidden on insecure origins, where browsers block it;
              manual entry below still works) */}
          {secure !== false && (
            <>
          {/* Camera */}
          <section className="overflow-hidden rounded-2xl border border-border bg-black">
            <div className="relative aspect-[4/3]">
              <video
                ref={videoRef}
                className="h-full w-full object-cover"
                muted
                playsInline
                autoPlay
              />
              {cameraStatus === "scanning" && (
                <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-brand/90 shadow-[0_0_0_2000px_rgba(0,0,0,0.30)]" />
              )}
              {cameraStatus === "starting" && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-base font-medium text-white">
                  {t("mobileScanner.cameraStarting")}
                </div>
              )}
              {paused && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-base font-medium text-white">
                  {t("mobileScanner.paused")}
                </div>
              )}
              {cameraStatus === "error" && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/85 p-5 text-center text-base text-white">
                  {cameraError ? t(cameraError) : t("mobileScanner.cameraError")}
                </div>
              )}
            </div>
            <p className="bg-surface px-4 py-2 text-center text-sm text-foreground-muted">
              {t("mobileScanner.pointAtCode")}
            </p>
          </section>

          {/* Big touch controls */}
          <div className="grid grid-cols-3 gap-2">
            <Button
              type="button"
              variant="secondary"
              className="min-h-14 text-base"
              onClick={() => setPaused((p) => !p)}
            >
              {paused ? (
                <Play className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Pause className="h-5 w-5" aria-hidden="true" />
              )}
              {paused ? t("mobileScanner.resume") : t("mobileScanner.pause")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-14 text-base"
              disabled={!torchSupported || paused}
              onClick={() => void toggleTorch()}
              aria-pressed={torchOn}
            >
              {torchOn ? (
                <FlashlightOff className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Flashlight className="h-5 w-5" aria-hidden="true" />
              )}
              {t("mobileScanner.torch")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="min-h-14 text-base"
              onClick={() => {
                setCameraDeviceId("");
                setFacingMode((m) => (m === "environment" ? "user" : "environment"));
              }}
            >
              <SwitchCamera className="h-5 w-5" aria-hidden="true" />
              {t("mobileScanner.switchCamera")}
            </Button>
          </div>

          {cameraDevices.length > 2 && (
            <select
              aria-label={t("mobileScanner.switchCamera")}
              value={cameraDeviceId}
              onChange={(e) => setCameraDeviceId(e.target.value)}
              className="min-h-12 w-full rounded-xl border border-border bg-surface px-3 py-2 text-base"
            >
              <option value="">{t("mobileScanner.defaultCamera")}</option>
              {cameraDevices.map((d, i) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `${t("mobileScanner.switchCamera")} ${i + 1}`}
                </option>
              ))}
            </select>
          )}
            </>
          )}

          {/* Manual entry */}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submitManual();
            }}
          >
            <label className="sr-only" htmlFor="mobile-scanner-manual">
              {t("mobileScanner.manualLabel")}
            </label>
            <input
              id="mobile-scanner-manual"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder={t("mobileScanner.manualPlaceholder")}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="send"
              className="min-h-14 min-w-0 flex-1 rounded-xl border border-border bg-surface px-4 py-3 text-lg"
            />
            <Button type="submit" className="min-h-14 px-5 text-base">
              <Keyboard className="h-5 w-5" aria-hidden="true" />
              {t("mobileScanner.manualSend")}
            </Button>
          </form>

          {/* Last scan */}
          {lastResult && (
            <section
              aria-live="polite"
              className={`rounded-2xl border p-4 ${
                lastResult.status === "ok"
                  ? "border-success/40 bg-success-soft"
                  : lastResult.status === "duplicate"
                    ? "border-border bg-surface"
                    : "border-danger/40 bg-danger-soft"
              }`}
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-foreground-muted">
                {t("mobileScanner.lastScan")}
              </p>
              {lastResult.status === "ok" && lastResult.product ? (
                <div className="mt-2 flex items-center gap-3">
                  {lastImage && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={lastImage}
                      alt=""
                      className="h-16 w-16 shrink-0 rounded-xl border border-border bg-white object-cover"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-lg font-semibold">
                      {lastResult.product.name}
                    </p>
                    {(lastResult.product.size || lastResult.product.color) && (
                      <p className="text-sm text-foreground-muted">
                        {[lastResult.product.size, lastResult.product.color]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                    <p className="text-base">
                      <span className="font-bold">
                        {formatPrice(lastResult.product.price)}
                      </span>
                      {typeof lastResult.product.stock === "number" && (
                        <span className="text-foreground-muted">
                          {" · "}
                          {t("mobileScanner.stockLabel", {
                            count: lastResult.product.stock,
                          })}
                        </span>
                      )}
                    </p>
                    <p className="truncate font-mono text-xs text-foreground-muted">
                      {lastResult.product.barcode ||
                        lastResult.product.sku ||
                        lastResult.code}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-base font-medium">
                  {lastResult.status === "duplicate"
                    ? t("mobileScanner.duplicateCode")
                    : lastResult.status === "unknown"
                      ? lastResult.message ||
                        t("mobileScanner.unknownCode", { code: lastResult.code })
                      : t("mobileScanner.scanFailed")}
                </p>
              )}
            </section>
          )}

          {/* History */}
          <section>
            <h2 className="mb-2 text-base font-semibold">
              {t("mobileScanner.history")}
            </h2>
            {history.length === 0 ? (
              <p className="text-base text-foreground-muted">
                {t("mobileScanner.historyEmpty")}
              </p>
            ) : (
              <ul className="divide-y divide-border-subtle rounded-2xl border border-border bg-surface">
                {history.map((entry, i) => (
                  <li
                    key={`${entry.at}-${i}`}
                    className="flex items-center gap-3 px-4 py-3"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        entry.status === "ok"
                          ? "bg-success"
                          : entry.status === "duplicate"
                            ? "bg-foreground-muted/40"
                            : "bg-danger"
                      }`}
                    />
                    <span className="min-w-0 flex-1 truncate text-base">
                      {entry.productName || entry.code}
                    </span>
                    {typeof entry.price === "number" && (
                      <span className="text-base font-medium">
                        {formatPrice(entry.price)}
                      </span>
                    )}
                    <span className="text-sm text-foreground-muted">
                      {new Date(entry.at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Connection actions */}
          <div className="mt-auto grid grid-cols-2 gap-2 pb-2">
            <Button
              type="button"
              variant="secondary"
              className="min-h-14 text-base"
              onClick={() => sessionRef.current && connectWs(sessionRef.current)}
            >
              <RefreshCw className="h-5 w-5" aria-hidden="true" />
              {t("mobileScanner.reconnect")}
            </Button>
            <Button
              type="button"
              variant="danger"
              className="min-h-14 text-base"
              onClick={disconnect}
            >
              <Unplug className="h-5 w-5" aria-hidden="true" />
              {t("mobileScanner.disconnect")}
            </Button>
          </div>
          {session?.deviceName && (
            <p className="pb-2 text-center text-sm text-foreground-muted">
              {session.deviceName}
            </p>
          )}
        </>
      )}
    </main>
  );
}
