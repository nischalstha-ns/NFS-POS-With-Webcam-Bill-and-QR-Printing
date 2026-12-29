"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Copy, RefreshCw, Smartphone, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/components/I18nProvider";
import { api, describeApiError } from "@/lib/api";
import {
  LAN_ORIGIN_STORAGE_KEY,
  buildPairingUrl,
  isHttpNonLocalhostOrigin,
  type DevicesResponse,
  type MobileScannerConfig,
  type PairingResponse,
  type ScannerDevice,
} from "@/lib/mobileScanner";

const MAX_USES_OPTIONS = [1, 2, 3, 5, 10];

function formatCountdown(msLeft: number): string {
  const totalSec = Math.max(0, Math.ceil(msLeft / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * POS-side pairing panel: generate a pairing QR for a phone, manage paired
 * phones and the duplicate-scan cooldown. Rendered inside a Modal when
 * onClose is given (the POS toolbar button), or as a plain card otherwise
 * (e.g. embedded in Settings).
 */
export function MobileScannerPanel({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation();
  const { show } = useToast();

  const [devices, setDevices] = useState<ScannerDevice[]>([]);
  const [config, setConfig] = useState<MobileScannerConfig | null>(null);
  const [loadError, setLoadError] = useState("");
  const [pairing, setPairing] = useState<PairingResponse | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [maxUses, setMaxUses] = useState(1);
  const [origin, setOrigin] = useState("");
  const [qrState, setQrState] = useState<{ url: string; data: string }>({ url: "", data: "" });
  const [now, setNow] = useState(() => Date.now());
  const [cooldownInput, setCooldownInput] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);
  const cooldownTouched = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const r = await api.get<DevicesResponse>("/mobile-scanner/devices");
      setDevices(r.devices ?? []);
      setConfig(r.config ?? null);
      if (r.config && !cooldownTouched.current) {
        setCooldownInput(String(r.config.duplicateCooldownMs));
      }
      setLoadError("");
    } catch (e) {
      setLoadError(describeApiError(e, t("mobileScanner.loadFailed")));
    }
  }, [t]);

  useEffect(() => {
    // The phone-reachable address defaults to how this till was opened, but
    // is editable: the till is often on localhost while the phone needs the
    // https LAN address (via Caddy) for camera access. Persist the choice.
    let initial = window.location.origin;
    try {
      initial = localStorage.getItem(LAN_ORIGIN_STORAGE_KEY) || initial;
    } catch {
      // storage blocked — origin field still works for this session
    }
    queueMicrotask(() => {
      setOrigin(initial);
      void refresh();
    });
    const poll = setInterval(() => void refresh(), 5000);
    return () => clearInterval(poll);
  }, [refresh]);

  // 1s tick for the pairing expiry countdown.
  useEffect(() => {
    if (!pairing) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [pairing]);

  const pairingUrl = pairing
    ? buildPairingUrl(
        origin,
        pairing.path || `/mobile-scanner?pair=${encodeURIComponent(pairing.pairToken)}`
      )
    : "";
  const pairingMsLeft = pairing ? new Date(pairing.expiresAt).getTime() - now : 0;
  const pairingExpired = !!pairing && pairingMsLeft <= 0;

  // Regenerate the QR whenever the URL changes (new pairing, edited origin).
  const qr = qrState.url === pairingUrl ? qrState.data : "";
  useEffect(() => {
    if (!pairingUrl) return;
    let stopped = false;
    QRCode.toDataURL(pairingUrl, { margin: 1, width: 280 })
      .then((d) => !stopped && setQrState({ url: pairingUrl, data: d }))
      .catch(() => !stopped && setQrState({ url: pairingUrl, data: "" }));
    return () => {
      stopped = true;
    };
  }, [pairingUrl]);

  async function generatePairing() {
    setPairingBusy(true);
    try {
      const r = await api.post<PairingResponse>("/mobile-scanner/pairing", {
        maxUses,
        minutes: config?.pairingMinutes,
      });
      setPairing(r);
      setNow(Date.now());
    } catch (e) {
      show(describeApiError(e, t("mobileScanner.pairingFailed")), "error");
    } finally {
      setPairingBusy(false);
    }
  }

  function changeOrigin(value: string) {
    setOrigin(value);
    try {
      localStorage.setItem(LAN_ORIGIN_STORAGE_KEY, value);
    } catch {
      // ignore — see above
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(pairingUrl);
      show(t("mobileScanner.copied"), "success");
    } catch {
      show(t("mobileScanner.copyBlocked"), "error");
    }
  }

  async function revoke(device: ScannerDevice) {
    try {
      await api.delete(`/mobile-scanner/devices/${encodeURIComponent(device.id)}`);
      setDevices((prev) => prev.filter((d) => d.id !== device.id));
      show(t("mobileScanner.revoked"), "success");
      void refresh();
    } catch (e) {
      show(describeApiError(e, t("mobileScanner.loadFailed")), "error");
    }
  }

  async function saveConfig() {
    const duplicateCooldownMs = Number(cooldownInput);
    if (!Number.isFinite(duplicateCooldownMs) || duplicateCooldownMs < 0) return;
    setSavingConfig(true);
    try {
      const r = await api.put<{ config?: MobileScannerConfig } | MobileScannerConfig>(
        "/mobile-scanner/config",
        { duplicateCooldownMs: Math.round(duplicateCooldownMs) }
      );
      const next = (r as { config?: MobileScannerConfig }).config ?? (r as MobileScannerConfig);
      if (next && typeof next.duplicateCooldownMs === "number") setConfig(next);
      cooldownTouched.current = false;
      show(t("mobileScanner.configSaved"), "success");
      void refresh();
    } catch (e) {
      show(describeApiError(e, t("mobileScanner.loadFailed")), "error");
    } finally {
      setSavingConfig(false);
    }
  }

  const connectedCount = devices.filter((d) => d.connected).length;
  const httpWarning = isHttpNonLocalhostOrigin(origin);

  const body = (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-foreground-muted">{t("mobileScanner.panelIntro")}</p>

      {loadError && (
        <p role="alert" className="text-sm text-danger">
          {loadError}
        </p>
      )}

      {/* Pairing QR */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-foreground-muted">
            {t("mobileScanner.maxUses")}
            <select
              value={maxUses}
              onChange={(e) => setMaxUses(Number(e.target.value))}
              className="min-h-11 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
            >
              {MAX_USES_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <Button type="button" onClick={generatePairing} disabled={pairingBusy} className="min-h-11">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {pairing ? t("mobileScanner.regenerate") : t("mobileScanner.generatePairing")}
          </Button>
          <span className="pb-2 text-sm" aria-live="polite">
            {connectedCount > 0 ? (
              <span className="font-medium text-success">
                {t("mobileScanner.connectedCount", { count: connectedCount })}
              </span>
            ) : (
              <span className="text-foreground-muted">
                {t("mobileScanner.connectedCount", { count: 0 })}
              </span>
            )}
          </span>
        </div>

        <label className="flex flex-col gap-1 text-xs font-medium text-foreground-muted">
          {t("mobileScanner.lanOrigin")}
          <input
            value={origin}
            onChange={(e) => changeOrigin(e.target.value)}
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://192.168.1.10"
            className="min-h-11 w-full rounded-lg border border-border bg-surface px-3 py-2 font-mono text-sm text-foreground"
          />
          <span className="font-normal">{t("mobileScanner.lanOriginHint")}</span>
        </label>
        {httpWarning && (
          <p role="alert" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-foreground">
            {t("mobileScanner.httpWarning")}
          </p>
        )}

        {pairing && (
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            {qr && !pairingExpired && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qr}
                alt={t("mobileScanner.qrAlt")}
                width={200}
                height={200}
                className="rounded-lg border border-border bg-white p-1"
              />
            )}
            <div className="min-w-0 flex-1">
              {pairingExpired ? (
                <p role="alert" className="text-sm font-medium text-danger">
                  {t("mobileScanner.pairingExpired")}
                </p>
              ) : (
                <>
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <Smartphone className="h-4 w-4 text-brand" aria-hidden="true" />
                    {t("mobileScanner.scanQrPrompt")}
                  </p>
                  <p className="mt-1 text-sm text-foreground-muted" aria-live="polite">
                    {t("mobileScanner.expiresIn", { time: formatCountdown(pairingMsLeft) })}
                  </p>
                </>
              )}
              <input
                readOnly
                aria-label={t("mobileScanner.pairingUrl")}
                value={pairingUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-foreground"
              />
              <div className="mt-2">
                <Button type="button" variant="secondary" onClick={copyLink} className="min-h-11">
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  {t("mobileScanner.copyLink")}
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Paired phones */}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">{t("mobileScanner.devices")}</h3>
        {devices.length === 0 ? (
          <p className="text-sm text-foreground-muted">{t("mobileScanner.noDevices")}</p>
        ) : (
          <ul className="divide-y divide-border-subtle rounded-lg border border-border">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${d.connected ? "bg-success" : "bg-foreground-muted/40"}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{d.name}</p>
                  <p className="text-xs text-foreground-muted">
                    {d.connected
                      ? t("mobileScanner.deviceConnected")
                      : t("mobileScanner.deviceOffline")}
                    {d.lastSeenAt
                      ? ` · ${t("mobileScanner.lastSeen", {
                          time: new Date(d.lastSeenAt).toLocaleString(),
                        })}`
                      : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => void revoke(d)}
                  aria-label={`${t("mobileScanner.revoke")} ${d.name}`}
                  className="min-h-11 text-danger"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  {t("mobileScanner.revoke")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Config */}
      <section className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-xs font-medium text-foreground-muted">
          {t("mobileScanner.cooldown")}
          <span className="flex gap-2">
            <input
              value={cooldownInput}
              onChange={(e) => {
                cooldownTouched.current = true;
                setCooldownInput(e.target.value);
              }}
              type="number"
              min={0}
              step={100}
              inputMode="numeric"
              className="min-h-11 w-36 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
            />
            <Button
              type="button"
              variant="secondary"
              onClick={saveConfig}
              disabled={savingConfig || cooldownInput.trim() === ""}
              className="min-h-11"
            >
              {t("mobileScanner.saveConfig")}
            </Button>
          </span>
          <span className="font-normal">{t("mobileScanner.cooldownHint")}</span>
        </label>
      </section>
    </div>
  );

  if (onClose) {
    return (
      <Modal title={t("mobileScanner.title")} onClose={onClose} size="lg">
        {body}
      </Modal>
    );
  }
  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <h2 className="mb-3 text-base font-semibold">{t("mobileScanner.title")}</h2>
      {body}
    </div>
  );
}
