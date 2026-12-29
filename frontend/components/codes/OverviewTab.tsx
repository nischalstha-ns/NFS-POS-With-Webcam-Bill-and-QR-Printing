"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Printer, RefreshCw } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { CodesNfsQr } from "@/components/CodesNfsQr";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { StatCard } from "@/components/ui/Bits";
import { Toggle } from "@/components/ui/Toggle";
import { api, ApiError, describeApiError } from "@/lib/api";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import type { TranslationKey } from "@/lib/i18n";
import {
  QR_SETTING_KEYS,
  normalizeBridge,
  normalizeHistory,
  normalizeSettings,
  type CodesSettings,
  type QrSettingKey,
} from "./logic";
import { SectionState, fmtDate, inputCls, labelCls, useAsyncData } from "./shared";

const STAT_DEFS: { keys: string[]; labelKey: TranslationKey }[] = [
  { keys: ["totalProducts", "products", "productCount"], labelKey: "codes.ovTotalProducts" },
  { keys: ["productsWithNfs", "withNfs", "withCode", "productsWithCode"], labelKey: "codes.ovWithNfs" },
  { keys: ["productsWithoutNfs", "withoutNfs", "withoutCode", "productsWithoutCode"], labelKey: "codes.ovWithoutNfs" },
  { keys: ["totalCodes", "codes", "codeCount"], labelKey: "codes.ovTotalCodes" },
  { keys: ["activeCodes", "active"], labelKey: "codes.ovActiveCodes" },
  { keys: ["deactivatedCodes", "deactivated"], labelKey: "codes.ovDeactivated" },
  { keys: ["archivedCodes", "archived"], labelKey: "codes.ovArchived" },
  { keys: ["labelsPrintedToday", "printedToday", "printsToday"], labelKey: "codes.ovPrintedToday" },
  { keys: ["printJobsToday", "jobsToday"], labelKey: "codes.ovJobsToday" },
  { keys: ["queuedJobs", "pendingJobs", "jobsInQueue", "activeJobs"], labelKey: "codes.ovQueuedJobs" },
  { keys: ["failedJobs"], labelKey: "codes.ovFailedJobs" },
  { keys: ["templateCount", "templates"], labelKey: "codes.ovTemplates" },
  { keys: ["printerCount", "printers"], labelKey: "codes.ovPrinters" },
];

const QR_LABELS: Record<QrSettingKey, TranslationKey> = {
  includeNfs: "codes.qrIncludeNfs",
  includeName: "codes.qrIncludeName",
  includeSku: "codes.qrIncludeSku",
  includeBarcode: "codes.qrIncludeBarcode",
  includePrice: "codes.qrIncludePrice",
  includeVariant: "codes.qrIncludeVariant",
  includeUrl: "codes.qrIncludeUrl",
};

type Rec = Record<string, unknown>;

function extractStats(raw: unknown): { labelKey?: TranslationKey; label?: string; value: number }[] {
  const root = (raw && typeof raw === "object" ? raw : {}) as Rec;
  const stats = (root.stats && typeof root.stats === "object" ? root.stats : root) as Rec;
  const out: { labelKey?: TranslationKey; label?: string; value: number }[] = [];
  const used = new Set<string>();
  for (const def of STAT_DEFS) {
    for (const k of def.keys) {
      if (typeof stats[k] === "number") {
        out.push({ labelKey: def.labelKey, value: stats[k] as number });
        used.add(k);
        break;
      }
    }
  }
  if (out.length === 0) {
    // Unknown envelope: show whatever numeric stats the server sent,
    // labelled with their own keys rather than inventing meanings.
    for (const [k, v] of Object.entries(stats)) {
      if (typeof v === "number" && !used.has(k)) out.push({ label: k, value: v });
    }
  }
  return out;
}

function extractRecent(raw: unknown) {
  const root = (raw && typeof raw === "object" ? raw : {}) as Rec;
  const list = root.recentActivity ?? root.recent ?? root.activity ?? root.history;
  if (!Array.isArray(list)) return [];
  return list.map((r) => normalizeHistory((r ?? {}) as Rec));
}

export function OverviewTab({ goTab }: { goTab: (tab: string) => void }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const { withPasswordConfirm } = usePasswordConfirm();
  const overview = useAsyncData(() => api.get<unknown>("/codes/overview"), []);
  const bridge = useAsyncData(async () => normalizeBridge(await api.get<unknown>("/codes/bridge/status")), []);
  const settingsLoad = useAsyncData(async () => normalizeSettings(await api.get<unknown>("/codes/settings")), []);

  const [settings, setSettings] = useState<CodesSettings | null>(null);
  const [bridgeToken, setBridgeToken] = useState("");
  const [saving, setSaving] = useState(false);

  const [settingsSource, setSettingsSource] = useState<CodesSettings | null>(null);
  if (settingsLoad.data && settingsLoad.data !== settingsSource) {
    setSettingsSource(settingsLoad.data);
    setSettings(settingsLoad.data);
  }

  async function saveSettings() {
    if (!settings) return;
    setSaving(true);
    try {
      const payload: Rec = {
        ...settings.raw,
        qr: { ...settings.qrRaw, ...settings.qr },
        qrContent: { ...settings.qrRaw, ...settings.qr },
        bridgeUrl: settings.bridgeUrl || undefined,
      };
      if (bridgeToken.trim()) payload.bridgeToken = bridgeToken.trim();
      let savedRaw: unknown;
      try {
        savedRaw = await api.put<unknown>("/codes/settings", payload);
      } catch (err) {
        // Bridge URL moved while a token is saved: confirm password (or
        // re-enter the token) before the stored token goes to the new host.
        if (!(err instanceof ApiError) || err.code !== "PASSWORD_CONFIRM_REQUIRED") throw err;
        savedRaw = await withPasswordConfirm(t("settings.saver.passwordPrompt"), (confirmPassword) =>
          api.put<unknown>("/codes/settings", { ...payload, confirmPassword })
        );
        if (!savedRaw) return;
      }
      const saved = normalizeSettings(savedRaw);
      setSettings(saved);
      setBridgeToken("");
      show(t("codes.settingsSaved"), "success");
      bridge.reload();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setSaving(false);
    }
  }

  const stats = overview.data ? extractStats(overview.data) : [];
  const recent = overview.data ? extractRecent(overview.data) : [];
  const bridgeStatus = bridge.data;

  return (
    <div className="flex flex-col gap-6">
      {/* Bridge status — honest banner, never a fake "connected". */}
      <Card className={`p-4 ${bridgeStatus?.connected ? "border-success/40 bg-success-soft/40" : "border-warning/40 bg-warning-soft/40"}`}>
        <div className="flex flex-wrap items-center gap-3">
          {bridgeStatus?.connected ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          )}
          <div className="min-w-56 flex-1">
            <p className="text-sm font-semibold text-foreground">
              {bridge.loading
                ? t("codes.loadingSection")
                : bridgeStatus?.connected
                  ? t("codes.bridgeConnected")
                  : t("codes.bridgeDisconnected")}
            </p>
            <p className="mt-0.5 text-xs text-foreground-muted">
              {bridgeStatus?.connected
                ? [
                    bridgeStatus.version ? t("codes.bridgeVersion", { version: bridgeStatus.version }) : null,
                    bridgeStatus.printerCount != null ? t("codes.bridgePrintersFound", { count: bridgeStatus.printerCount }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || t("codes.bridgeConnected")
                : t("codes.bridgeFallbackHint")}
            </p>
          </div>
          <Button variant="secondary" onClick={bridge.reload} disabled={bridge.loading}>
            <RefreshCw className={`h-4 w-4 ${bridge.loading ? "animate-spin" : ""}`} aria-hidden="true" />
            {t("codes.refresh")}
          </Button>
          <Button variant="secondary" onClick={() => goTab("printers")}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t("codes.tabPrinters")}
          </Button>
        </div>
      </Card>

      <CodesNfsQr />

      <SectionState
        loading={overview.loading && !overview.data}
        error={overview.error}
        empty={!!overview.data && stats.length === 0 && recent.length === 0}
        emptyTitle={t("codes.ovNoStats")}
        onRetry={overview.reload}
      >
        <div className="flex flex-col gap-6">
          {stats.length > 0 && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {stats.map((s, i) => (
                <StatCard key={s.labelKey ?? s.label} label={s.labelKey ? t(s.labelKey) : (s.label ?? "")} value={s.value} index={i} accent={i === 0} />
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={() => goTab("print")}>{t("codes.ovOpenPrintCenter")}</Button>
            <Button variant="secondary" onClick={() => goTab("queue")}>
              {t("codes.ovViewQueue")}
            </Button>
            <Button variant="secondary" onClick={overview.reload} disabled={overview.loading}>
              <RefreshCw className={`h-4 w-4 ${overview.loading ? "animate-spin" : ""}`} aria-hidden="true" />
              {t("codes.refresh")}
            </Button>
          </div>

          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold text-foreground">{t("codes.ovRecent")}</h2>
            {recent.length === 0 ? (
              <p className="py-4 text-sm text-foreground-muted">{t("codes.ovNoRecent")}</p>
            ) : (
              <ul className="divide-y divide-border">
                {recent.slice(0, 10).map((entry, i) => (
                  <li key={entry.id || i} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
                    <span className="text-foreground/85">
                      <span className="font-medium">{entry.action || "—"}</span>
                      {entry.productName && <span> · {entry.productName}</span>}
                      {entry.nfsCode && <span className="font-mono text-xs"> · {entry.nfsCode}</span>}
                    </span>
                    <span className="text-xs text-foreground-muted">{fmtDate(entry.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </SectionState>

      {/* QR content + bridge settings */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground">{t("codes.settingsTitle")}</h2>
        <p className="mt-1 text-xs text-foreground-muted">{t("codes.settingsHint")}</p>
        <SectionState loading={settingsLoad.loading && !settings} error={settingsLoad.error} onRetry={settingsLoad.reload}>
          {settings && (
            <form className="mt-4 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); saveSettings(); }}>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {QR_SETTING_KEYS.filter((k) => k in settings.qr).map((k) => (
                  <Toggle
                    key={k}
                    label={t(QR_LABELS[k])}
                    checked={!!settings.qr[k]}
                    onChange={(v) => setSettings({ ...settings, qr: { ...settings.qr, [k]: v } })}
                  />
                ))}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className={labelCls}>{t("codes.bridgeUrl")}</span>
                  <input
                    className={inputCls}
                    value={settings.bridgeUrl}
                    placeholder="http://127.0.0.1:9123"
                    onChange={(e) => setSettings({ ...settings, bridgeUrl: e.target.value })}
                  />
                  <span className="text-xs text-foreground-muted">{t("codes.bridgeUrlHint")}</span>
                </label>
                <label className="flex flex-col gap-1">
                  <span className={labelCls}>{t("codes.bridgeToken")}</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    className={inputCls}
                    value={bridgeToken}
                    onChange={(e) => setBridgeToken(e.target.value)}
                  />
                  <span className="text-xs text-foreground-muted">
                    {settings.bridgeTokenSet ? t("codes.bridgeTokenSet") : t("codes.bridgeTokenNotSet")}
                  </span>
                </label>
              </div>
              <div>
                <Button type="submit" disabled={saving}>
                  {saving ? t("codes.saving") : t("codes.settingsSave")}
                </Button>
              </div>
            </form>
          )}
        </SectionState>
      </Card>
    </div>
  );
}

