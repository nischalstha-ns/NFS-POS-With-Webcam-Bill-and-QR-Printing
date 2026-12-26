"use client";

import { useState } from "react";
import { AlertTriangle, Barcode, CheckCircle2, Printer, QrCode, RefreshCw } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Bits";
import { api, describeApiError } from "@/lib/api";
import { normalizeBridge, normalizePrinter, type PrinterInfo } from "./logic";
import { SectionState, fmtDate, inputCls, labelCls, useAsyncData } from "./shared";
import { useRovingNavigation } from "@/hooks/useKeyboard";

const ROLES = ["", "label", "receipt", "a4", "general"] as const;
const LANGUAGES = ["none", "escpos", "zpl", "tspl"] as const;

export function PrintersTab() {
  const { ref: tableNavRef, onKeyDown: tableNavKeyDown } = useRovingNavigation({ itemSelector: "[data-kb-row]", orientation: "rows" });
  const { t } = useTranslation();
  const { show } = useToast();
  const bridge = useAsyncData(async () => normalizeBridge(await api.get<unknown>("/codes/bridge/status")), []);
  const printers = useAsyncData(async () => {
    const raw = await api.get<unknown>("/codes/printers");
    const list = Array.isArray(raw)
      ? raw
      : ((raw as { printers?: unknown[]; items?: unknown[] })?.printers ?? (raw as { items?: unknown[] })?.items ?? []);
    return (list as Record<string, unknown>[]).map(normalizePrinter);
  }, []);
  const [drafts, setDrafts] = useState<Record<string, { role: string; language: string }>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const connected = bridge.data?.connected === true;
  const rows = printers.data ?? [];

  function refreshAll() {
    bridge.reload();
    printers.reload();
  }

  async function save(p: PrinterInfo) {
    const draft = drafts[p.key] ?? { role: "", language: "none" };
    setBusyKey(p.key);
    try {
      await api.put(`/codes/printers/${encodeURIComponent(p.key)}`, {
        role: draft.role || null,
        language: draft.language,
      });
      show(t("codes.printerSaved"), "success");
      printers.reload();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusyKey(null);
    }
  }

  async function test(p: PrinterInfo, kind: "test" | "barcode" | "qr") {
    setBusyKey(p.key);
    try {
      if (kind === "test") await api.post("/codes/printers/test", { printerKey: p.key });
      else await api.post("/codes/printers/sample", { printerKey: p.key, kind });
      show(t("codes.testSent", { name: p.name }), "success");
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusyKey(null);
    }
  }

  const roleLabel = (role: string) =>
    role === "label"
      ? t("codes.roleLabel")
      : role === "receipt"
        ? t("codes.roleReceipt")
        : role === "a4"
          ? t("codes.roleA4")
          : role === "general"
            ? t("codes.roleGeneral")
            : t("codes.roleNone");

  return (
    <div className="flex flex-col gap-6">
      <Card className={`p-4 ${connected ? "border-success/40 bg-success-soft/40" : "border-warning/40 bg-warning-soft/40"}`}>
        <div className="flex flex-wrap items-center gap-3">
          {connected ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          )}
          <div className="min-w-56 flex-1">
            <p className="text-sm font-semibold text-foreground">
              {bridge.loading ? t("codes.loadingSection") : connected ? t("codes.bridgeConnected") : t("codes.bridgeDisconnected")}
            </p>
            <p className="mt-0.5 text-xs text-foreground-muted">
              {connected
                ? [
                    bridge.data?.version ? t("codes.bridgeVersion", { version: bridge.data.version }) : null,
                    bridge.data?.url,
                    bridge.data?.printerCount != null ? t("codes.bridgePrintersFound", { count: bridge.data.printerCount }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : (bridge.data?.message ?? t("codes.bridgeFallbackHint"))}
            </p>
          </div>
          <Button variant="secondary" onClick={refreshAll} disabled={bridge.loading || printers.loading}>
            <RefreshCw className={`h-4 w-4 ${bridge.loading || printers.loading ? "animate-spin" : ""}`} aria-hidden="true" />
            {t("codes.refresh")}
          </Button>
        </div>
      </Card>

      {!connected && !bridge.loading && (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground">{t("codes.setupTitle")}</h2>
          <p className="mt-1 text-sm text-foreground-muted">{t("codes.setupHint")}</p>
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase text-foreground-muted">{t("codes.setupLinux")}</h3>
              <pre className="overflow-x-auto rounded-xl bg-surface-muted p-3 font-mono text-xs text-foreground">{`cd print-bridge
PRINT_BRIDGE_TOKEN=<your-token> node bridge.js`}</pre>
            </div>
            <div>
              <h3 className="mb-1.5 text-xs font-semibold uppercase text-foreground-muted">{t("codes.setupWindows")}</h3>
              <pre className="overflow-x-auto rounded-xl bg-surface-muted p-3 font-mono text-xs text-foreground">{`cd print-bridge
$env:PRINT_BRIDGE_TOKEN = "<your-token>"
node bridge.js`}</pre>
            </div>
          </div>
          <p className="mt-3 text-xs text-foreground-muted">{t("codes.setupAndroidNote")}</p>
        </Card>
      )}

      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold text-foreground">{t("codes.printersDiscovered")}</h2>
        <SectionState
          loading={printers.loading && !printers.data}
          error={printers.error}
          empty={!!printers.data && rows.length === 0}
          emptyTitle={t("codes.noPrinters")}
          emptyHint={t("codes.noPrintersHint")}
          onRetry={printers.reload}
        >
          <div className="overflow-x-auto">
            <table ref={tableNavRef} onKeyDown={tableNavKeyDown} className="w-full min-w-[980px] text-left text-sm">
              <thead>
                <tr className="text-xs uppercase text-foreground/50">
                  <th className="py-2 pr-3">{t("codes.colPrinterName")}</th>
                  <th className="py-2 pr-3">{t("codes.colModel")}</th>
                  <th className="py-2 pr-3">{t("codes.colConnection")}</th>
                  <th className="py-2 pr-3">{t("codes.colDefault")}</th>
                  <th className="py-2 pr-3">{t("codes.colStatus")}</th>
                  <th className="py-2 pr-3">{t("codes.colCapabilities")}</th>
                  <th className="py-2 pr-3">{t("codes.colLastSeen")}</th>
                  <th className="py-2 text-right">{t("codes.colActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((p) => {
                  const draft = drafts[p.key] ?? { role: p.role ?? "", language: (p.language ?? "none").toLowerCase() };
                  const busy = busyKey === p.key;
                  return (
                    <tr key={p.key} data-kb-row tabIndex={-1} className="align-top">
                      <td className="py-3 pr-3">
                        <p className="flex items-center gap-1.5 font-medium text-foreground">
                          <Printer className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
                          {p.name || t("codes.unknown")}
                        </p>
                        <p className="font-mono text-[11px] text-foreground-muted">{p.key}</p>
                      </td>
                      <td className="py-3 pr-3 text-foreground/75">{p.model ?? t("codes.unknown")}</td>
                      <td className="py-3 pr-3 text-foreground/75">{p.connection ?? t("codes.unknown")}</td>
                      <td className="py-3 pr-3">
                        {p.isDefault == null ? (
                          <span className="text-foreground-muted">{t("codes.unknown")}</span>
                        ) : p.isDefault ? (
                          <Badge tone="brand">{t("codes.yes")}</Badge>
                        ) : (
                          <span className="text-foreground-muted">{t("codes.no")}</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-foreground/75">{p.status ?? t("codes.unknown")}</td>
                      <td className="py-3 pr-3">
                        {p.capabilities.length === 0 ? (
                          <span className="text-foreground-muted">{t("codes.unknown")}</span>
                        ) : (
                          <span className="flex max-w-56 flex-wrap gap-1">
                            {p.capabilities.map((c) => (
                              <Badge key={c}>{c}</Badge>
                            ))}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-xs text-foreground/60">{p.lastSeenAt ? fmtDate(p.lastSeenAt) : "—"}</td>
                      <td className="py-3">
                        <div className="flex min-w-64 flex-col gap-2">
                          <div className="grid grid-cols-2 gap-2">
                            <label className="flex flex-col gap-1">
                              <span className={labelCls}>{t("codes.printerRole")}</span>
                              <select
                                className={inputCls}
                                value={draft.role}
                                aria-label={`${t("codes.printerRole")} — ${p.name}`}
                                onChange={(e) => setDrafts((d) => ({ ...d, [p.key]: { ...draft, role: e.target.value } }))}
                              >
                                {ROLES.map((r) => (
                                  <option key={r} value={r}>{roleLabel(r)}</option>
                                ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className={labelCls}>{t("codes.printerLanguage")}</span>
                              <select
                                className={inputCls}
                                value={draft.language}
                                aria-label={`${t("codes.printerLanguage")} — ${p.name}`}
                                onChange={(e) => setDrafts((d) => ({ ...d, [p.key]: { ...draft, language: e.target.value } }))}
                              >
                                {LANGUAGES.map((l) => (
                                  <option key={l} value={l}>{l === "none" ? t("codes.langNone") : l.toUpperCase().replace("ESCPOS", "ESC/POS")}</option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <p className="text-[11px] text-foreground-muted">{t("codes.langHint")}</p>
                          <div className="flex flex-wrap gap-1.5">
                            <Button variant="secondary" className="px-2.5 py-1.5 text-xs" disabled={busy} onClick={() => save(p)}>
                              {t("codes.save")}
                            </Button>
                            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" disabled={busy || !connected} onClick={() => test(p, "test")}>
                              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                              {t("codes.testPrint")}
                            </Button>
                            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" disabled={busy || !connected} onClick={() => test(p, "barcode")}>
                              <Barcode className="h-3.5 w-3.5" aria-hidden="true" />
                              {t("codes.sampleBarcode")}
                            </Button>
                            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" disabled={busy || !connected} onClick={() => test(p, "qr")}>
                              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                              {t("codes.sampleQr")}
                            </Button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionState>
      </Card>
    </div>
  );
}
