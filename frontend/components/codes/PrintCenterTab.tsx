"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Download, Printer, X } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { api, ApiError, describeApiError } from "@/lib/api";
import { productImageSrc } from "@/lib/productImage";
import type { TranslationKey } from "@/lib/i18n";
import {
  DEFAULT_LAYOUT,
  PRINT_MODES,
  computeGrid,
  expandLabels,
  isActiveJob,
  jobSignature,
  normalizeBridge,
  normalizeJob,
  normalizePrinter,
  normalizeTemplate,
  pageSizeMm,
  selectionTotals,
  validateLayout,
  type LayoutWarning,
  type PrintLayout,
  type PrintMode,
  type SelectedProduct,
} from "./logic";
import { LayoutForm } from "./LayoutForm";
import { useRovingNavigation } from "@/hooks/useKeyboard";
import { LabelArt, Pagination, downloadFromApi, fetchBlob, inputCls, labelCls, saveBlob, useAsyncData } from "./shared";

const WARNING_KEYS: Record<LayoutWarning, TranslationKey> = {
  noFit: "codes.warnNoFit",
  labelTooWide: "codes.warnLabelTooWide",
  labelTooTall: "codes.warnLabelTooTall",
  columnsMismatch: "codes.warnColumnsMismatch",
  rowsMismatch: "codes.warnRowsMismatch",
  marginsTooLarge: "codes.warnMarginsTooLarge",
  smallLabel: "codes.warnSmallLabel",
  qrTooSmall: "codes.qrTooSmall",
  invalidSize: "codes.warnInvalidSize",
};

const MODE_KEYS: Record<PrintMode, TranslationKey> = {
  barcode: "codes.modeBarcode",
  qr: "codes.modeQr",
  both: "codes.modeBoth",
  info: "codes.modeInfo",
  full: "codes.modeFull",
};

async function fetchJson(path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: "POST",
      credentials: "include",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("Network error — check your connection and try again", 0);
  }
  const data = (await res.json().catch(() => undefined)) as { error?: string } | undefined;
  if (!res.ok) throw new ApiError(data?.error || res.statusText, res.status);
  return data;
}

export function PrintCenterTab({
  selection,
  updateItem,
  removeItem,
  goAllCodes,
  goQueue,
  initialTemplate,
}: {
  selection: SelectedProduct[];
  updateItem: (productId: number, patch: Partial<SelectedProduct>) => void;
  removeItem: (productId: number) => void;
  goAllCodes: () => void;
  goQueue: () => void;
  initialTemplate?: { layout: PrintLayout; mode: string | null; nonce: number } | null;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const { ref: listNavRef, onKeyDown: listNavKeyDown } = useRovingNavigation({ itemSelector: "[data-kb-row]", orientation: "rows" });
  const [mode, setMode] = useState<PrintMode>("both");
  const [layout, setLayout] = useState<PrintLayout>(DEFAULT_LAYOUT);
  const [templateId, setTemplateId] = useState<string>("");
  const [printerKey, setPrinterKey] = useState("");
  const [bulkCopies, setBulkCopies] = useState(1);
  const [previewPage, setPreviewPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState<{ kind: string; progress: number | null } | null>(null);
  const [printable, setPrintable] = useState(false);
  const attemptRef = useRef<{ signature: string; key: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const createdJobRef = useRef<number | null>(null);

  const templates = useAsyncData(async () => {
    const raw = await api.get<unknown>("/codes/templates");
    const list = Array.isArray(raw)
      ? raw
      : ((raw as { templates?: unknown[]; items?: unknown[] })?.templates ?? (raw as { items?: unknown[] })?.items ?? []);
    return (list as Record<string, unknown>[]).map(normalizeTemplate);
  }, []);
  const bridge = useAsyncData(async () => normalizeBridge(await api.get<unknown>("/codes/bridge/status")), []);
  const printers = useAsyncData(async () => {
    const raw = await api.get<unknown>("/codes/printers");
    const list = Array.isArray(raw)
      ? raw
      : ((raw as { printers?: unknown[]; items?: unknown[] })?.printers ?? (raw as { items?: unknown[] })?.items ?? []);
    return (list as Record<string, unknown>[]).map(normalizePrinter);
  }, []);

  const [seenTemplateNonce, setSeenTemplateNonce] = useState<number | null>(null);
  if (initialTemplate && initialTemplate.nonce !== seenTemplateNonce) {
    setSeenTemplateNonce(initialTemplate.nonce);
    setLayout(initialTemplate.layout);
    if (initialTemplate.mode && (PRINT_MODES as string[]).includes(initialTemplate.mode)) {
      setMode(initialTemplate.mode as PrintMode);
    }
  }
  if (!printerKey && printers.data?.length) {
    const def = printers.data.find((p) => p.isDefault) ?? printers.data[0];
    setPrinterKey(def.key);
  }

  const grid = useMemo(() => computeGrid(layout), [layout]);
  const totals = useMemo(() => selectionTotals(selection, grid.labelsPerPage), [selection, grid.labelsPerPage]);
  const warnings = useMemo(() => validateLayout(layout, mode), [layout, mode]);
  const labels = useMemo(() => expandLabels(selection), [selection]);
  const page = pageSizeMm(layout);
  const previewPages = Math.max(1, totals.pages);
  const safePreviewPage = Math.min(previewPage, previewPages);
  const bridgeConnected = bridge.data?.connected === true;
  const canPrint = selection.length > 0 && totals.labels > 0 && grid.labelsPerPage > 0 && !busy;

  function jobPayload(output: "pdf" | "browser" | "bridge") {
    return {
      items: selection.map((s) => ({ productId: s.productId, copies: s.copies, barcode: s.barcodeOn, qr: s.qrOn })),
      mode,
      layout,
      templateId: templateId ? Number(templateId) : undefined,
      output,
      printerKey: output === "bridge" ? printerKey || undefined : undefined,
    };
  }

  function idempotencyKeyFor(payload: unknown): string {
    const signature = jobSignature(payload);
    if (attemptRef.current?.signature === signature) return attemptRef.current.key;
    const key = crypto.randomUUID();
    attemptRef.current = { signature, key };
    return key;
  }

  async function createJob(output: "pdf" | "browser" | "bridge", signal: AbortSignal) {
    const payload = jobPayload(output);
    const key = idempotencyKeyFor(payload);
    const raw = await fetchJson("/codes/jobs", { idempotencyKey: key, ...payload }, signal);
    const job = normalizeJob(raw);
    createdJobRef.current = job.id || null;
    return job;
  }

  function beginBusy(kind: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    createdJobRef.current = null;
    setBusy({ kind, progress: null });
    return controller;
  }

  async function cancelBusy() {
    abortRef.current?.abort();
    const jobId = createdJobRef.current;
    if (jobId) {
      try {
        await api.post(`/codes/jobs/${jobId}/cancel`, {});
      } catch {
        // Job may already be finished; the abort already stopped our side.
      }
    }
    setBusy(null);
    show(t("codes.jobCancelledNote"), "info");
  }

  async function downloadPdf() {
    const controller = beginBusy("pdf");
    try {
      const job = await createJob("pdf", controller.signal);
      if (!job.id) throw new ApiError(t("codes.errors.generic"), 0);
      show(t("codes.jobCreated", { id: job.id }), "success");
      // Poll until the server finishes rendering (or fails), showing progress.
      let current = job;
      const deadline = Date.now() + 90_000;
      while (isActiveJob(current.status) && Date.now() < deadline) {
        setBusy({ kind: "pdf", progress: current.progress });
        await new Promise((r) => setTimeout(r, 800));
        if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
        current = normalizeJob(await api.get<unknown>(`/codes/jobs/${job.id}`));
      }
      if (current.status === "FAILED") throw new ApiError(current.error || t("codes.errors.generic"), 0);
      if (current.status === "CANCELLED" || current.status === "CANCELED") throw new DOMException("Aborted", "AbortError");
      const blob = await fetchBlob(`/codes/jobs/${job.id}/pdf`, { signal: controller.signal });
      saveBlob(blob, `nfs-labels-${job.id}.pdf`);
      attemptRef.current = null;
      show(t("codes.pdfDownloaded"), "success");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        show(t("codes.jobCancelledNote"), "info");
      } else {
        show(describeApiError(err, t("codes.errors.generic")), "error");
      }
    } finally {
      setBusy(null);
      abortRef.current = null;
    }
  }

  async function browserPrint() {
    const controller = beginBusy("browser");
    try {
      const job = await createJob("browser", controller.signal);
      attemptRef.current = null;
      if (job.id) show(t("codes.browserJobNote", { id: job.id }), "success");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setBusy(null);
        return;
      }
      // Fallback must still work when job recording fails.
      show(t("codes.browserJobFailed"), "error");
    }
    setBusy(null);
    setPrintable(true);
    // Let the printable sheet paint before opening the print dialog.
    requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
  }

  useEffect(() => {
    if (!printable) return;
    const cleanup = () => setPrintable(false);
    window.addEventListener("afterprint", cleanup);
    return () => window.removeEventListener("afterprint", cleanup);
  }, [printable]);

  async function sendToPrinter() {
    const controller = beginBusy("bridge");
    try {
      const job = await createJob("bridge", controller.signal);
      attemptRef.current = null;
      show(t("codes.jobSent", { id: job.id }), "success");
      goQueue();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") show(t("codes.jobCancelledNote"), "info");
      else show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusy(null);
      abortRef.current = null;
    }
  }

  async function calibration() {
    const controller = beginBusy("calibration");
    try {
      await downloadFromApi("/codes/calibration.pdf", "nfs-calibration.pdf", {
        method: "POST",
        body: { layout },
        signal: controller.signal,
      });
      show(t("codes.pdfDownloaded"), "success");
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        show(describeApiError(err, t("codes.errors.generic")), "error");
      }
    } finally {
      setBusy(null);
      abortRef.current = null;
    }
  }

  function applyTemplate(id: string) {
    setTemplateId(id);
    const tpl = templates.data?.find((x) => String(x.id) === id);
    if (tpl) {
      setLayout(tpl.layout);
      if (tpl.mode && (PRINT_MODES as string[]).includes(tpl.mode)) setMode(tpl.mode as PrintMode);
    }
  }

  const previewScale = (560 / Math.max(1, page.widthMm)) * zoom;
  const pageLabels = labels.slice((safePreviewPage - 1) * grid.labelsPerPage, safePreviewPage * grid.labelsPerPage);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="flex flex-col gap-6">
          {/* Selected products */}
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">
                {t("codes.pcSelected")} ({selection.length})
              </h2>
              <div className="flex items-end gap-2">
                <label className="flex flex-col gap-1">
                  <span className={labelCls}>{t("codes.bulkCopies")}</span>
                  <input
                    type="number"
                    min={1}
                    max={999}
                    className={`${inputCls} w-20`}
                    value={bulkCopies}
                    onChange={(e) => setBulkCopies(Math.max(1, Number.parseInt(e.target.value, 10) || 1))}
                  />
                </label>
                <Button
                  variant="secondary"
                  disabled={selection.length === 0}
                  onClick={() => selection.forEach((s) => updateItem(s.productId, { copies: bulkCopies }))}
                >
                  {t("codes.applyToAll")}
                </Button>
              </div>
            </div>
            {selection.length === 0 ? (
              <div className="py-6 text-center">
                <p className="text-sm font-medium text-foreground">{t("codes.pcNoSelection")}</p>
                <p className="mx-auto mt-1 max-w-sm text-sm text-foreground-muted">{t("codes.pcNoSelectionHint")}</p>
                <Button className="mt-4" onClick={goAllCodes}>{t("codes.pcGoAllCodes")}</Button>
              </div>
            ) : (
              <ul ref={listNavRef} onKeyDown={listNavKeyDown} className="divide-y divide-border">
                {selection.map((item) => {
                  const img = productImageSrc(item.imageFile);
                  return (
                    <li key={item.productId} data-kb-row data-kb-no-toggle tabIndex={-1} className="flex flex-wrap items-center gap-3 py-2.5">
                      {img ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={img} alt="" loading="lazy" className="h-9 w-9 rounded-lg object-cover" />
                      ) : (
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface-muted text-xs font-semibold text-foreground-muted" aria-hidden="true">
                          {(item.name || "?").slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <div className="min-w-32 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{item.name}</p>
                        <p className="font-mono text-xs text-foreground-muted">{item.nfsCode ?? item.sku ?? ""}</p>
                      </div>
                      <label className="flex items-center gap-1.5 text-xs text-foreground-muted">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={item.barcodeOn}
                          onChange={(e) => updateItem(item.productId, { barcodeOn: e.target.checked })}
                        />
                        {t("codes.barcodeToggle")}
                      </label>
                      <label className="flex items-center gap-1.5 text-xs text-foreground-muted">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={item.qrOn}
                          onChange={(e) => updateItem(item.productId, { qrOn: e.target.checked })}
                        />
                        {t("codes.qrToggle")}
                      </label>
                      <label className="flex items-center gap-1.5 text-xs text-foreground-muted">
                        {t("codes.copies")}
                        <input
                          type="number"
                          min={1}
                          max={999}
                          className={`${inputCls} w-[4.5rem] px-2 py-1.5`}
                          value={item.copies}
                          aria-label={`${t("codes.copies")} — ${item.name}`}
                          onChange={(e) =>
                            updateItem(item.productId, { copies: Math.max(1, Number.parseInt(e.target.value, 10) || 1) })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        aria-label={t("codes.removeFromSelection", { name: item.name })}
                        title={t("codes.removeFromSelection", { name: item.name })}
                        onClick={() => removeItem(item.productId)}
                        className="rounded-lg p-2 text-foreground/50 hover:bg-surface-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-4 text-center">
              <div>
                <dt className="text-xs text-foreground-muted">{t("codes.totalsUnique")}</dt>
                <dd className="text-lg font-semibold text-foreground">{totals.unique}</dd>
              </div>
              <div>
                <dt className="text-xs text-foreground-muted">{t("codes.totalsLabels")}</dt>
                <dd className="text-lg font-semibold text-foreground">{totals.labels}</dd>
              </div>
              <div>
                <dt className="text-xs text-foreground-muted">{t("codes.totalsPages")}</dt>
                <dd className="text-lg font-semibold text-foreground">{totals.pages}</dd>
              </div>
            </dl>
            <p role="status" className="mt-2 text-center text-sm font-medium text-foreground">
              {t("codes.exactCount", { products: totals.unique, labels: totals.labels })}
            </p>
          </Card>

          {/* Mode / template / layout */}
          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold text-foreground">{t("codes.layoutTitle")}</h2>
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className={labelCls}>{t("codes.mode")}</span>
                <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as PrintMode)}>
                  {PRINT_MODES.map((m) => (
                    <option key={m} value={m}>{t(MODE_KEYS[m])}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className={labelCls}>{t("codes.template")}</span>
                <select className={inputCls} value={templateId} onChange={(e) => applyTemplate(e.target.value)}>
                  <option value="">{t("codes.templateNone")}</option>
                  {(templates.data ?? []).map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <LayoutForm layout={layout} mode={mode} onChange={(l) => { setLayout(l); setPreviewPage(1); }} />
          </Card>
        </div>

        {/* Preview + output */}
        <div className="flex flex-col gap-6">
          <Card className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{t("codes.previewTitle")}</h2>
              <span className="text-xs text-foreground-muted">{t("codes.labelsPerPage", { count: grid.labelsPerPage })}</span>
              <label className="flex items-center gap-2 text-xs text-foreground-muted">
                {t("codes.zoom")}
                <input
                  type="range"
                  min={0.4}
                  max={2}
                  step={0.1}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  aria-label={t("codes.zoom")}
                />
              </label>
            </div>
            {(warnings.length > 0 || totals.labels > 500) && (
              <ul className="mb-3 flex flex-col gap-1" role="alert">
                {warnings.map((w) => (
                  <li key={w} className="flex items-center gap-1.5 text-xs font-medium text-warning">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {t(WARNING_KEYS[w])}
                  </li>
                ))}
                {totals.labels > 500 && (
                  <li className="flex items-center gap-1.5 text-xs font-medium text-warning">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {t("codes.warnManyLabels", { count: totals.labels })}
                  </li>
                )}
              </ul>
            )}
            <div className="codes-scroll-x rounded-xl bg-surface-muted p-4">
              <div
                className="relative mx-auto bg-white shadow"
                style={{ width: page.widthMm * previewScale, height: page.heightMm * previewScale }}
                role="img"
                aria-label={`${t("codes.previewTitle")} — ${t("codes.labelsPerPage", { count: grid.labelsPerPage })}`}
              >
                {layout.header && (
                  <div className="absolute inset-x-0 top-0 text-center text-[10px] font-semibold text-black">{layout.header}</div>
                )}
                {Array.from({ length: grid.labelsPerPage }).map((_, i) => {
                  const col = grid.columns ? i % grid.columns : 0;
                  const row = grid.columns ? Math.floor(i / grid.columns) : 0;
                  const item = pageLabels[i];
                  return (
                    <div
                      key={i}
                      className="absolute"
                      style={{
                        left: (layout.marginLeftMm + col * (layout.labelWidthMm + layout.gapXMm)) * previewScale,
                        top: (layout.marginTopMm + row * (layout.labelHeightMm + layout.gapYMm)) * previewScale,
                      }}
                    >
                      {item ? (
                        <LabelArt item={item} mode={mode} layout={layout} scale={previewScale} />
                      ) : (
                        <div
                          className="flex items-center justify-center border border-dashed border-gray-300 text-[9px] text-gray-400"
                          style={{ width: layout.labelWidthMm * previewScale, height: layout.labelHeightMm * previewScale }}
                        >
                          {t("codes.emptyPreviewSlot")}
                        </div>
                      )}
                    </div>
                  );
                })}
                {layout.footer && (
                  <div className="absolute inset-x-0 bottom-0 text-center text-[10px] text-black">{layout.footer}</div>
                )}
              </div>
            </div>
            <Pagination
              page={safePreviewPage}
              totalPages={previewPages}
              total={totals.labels}
              pageSize={Math.max(1, grid.labelsPerPage)}
              onPage={setPreviewPage}
            />
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold text-foreground">{t("codes.outputTitle")}</h2>
            {busy && (
              <div className="mb-4" role="status" aria-live="polite">
                <p className="text-sm text-foreground">
                  {busy.kind === "pdf" && busy.progress != null
                    ? t("codes.generatingPdf", { progress: Math.round(busy.progress) })
                    : t("codes.creatingJob")}
                </p>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full bg-brand transition-all"
                    style={{ width: busy.progress != null ? `${Math.min(100, Math.max(0, busy.progress))}%` : "40%" }}
                  />
                </div>
                <Button variant="secondary" className="mt-3" onClick={cancelBusy}>
                  {t("codes.cancelCreating")}
                </Button>
              </div>
            )}
            <div className="flex flex-col gap-3">
              <Button onClick={downloadPdf} disabled={!canPrint}>
                <Download className="h-4 w-4" aria-hidden="true" />
                {t("codes.downloadPdf")}
              </Button>
              <div>
                <Button variant="secondary" className="w-full" onClick={browserPrint} disabled={!canPrint}>
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  {t("codes.browserPrint")}
                </Button>
                <p className="mt-1 text-xs text-foreground-muted">{t("codes.browserPrintHint")}</p>
              </div>
              <div className="border-t border-border pt-3">
                <label className="mb-2 flex flex-col gap-1">
                  <span className={labelCls}>{t("codes.printerSelect")}</span>
                  <select
                    className={inputCls}
                    value={printerKey}
                    disabled={!bridgeConnected}
                    onChange={(e) => setPrinterKey(e.target.value)}
                  >
                    <option value="">{t("codes.printerNone")}</option>
                    {(printers.data ?? []).map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.name}
                        {p.isDefault ? ` (${t("codes.colDefault")})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <Button className="w-full" onClick={sendToPrinter} disabled={!canPrint || !bridgeConnected || !printerKey}>
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  {t("codes.sendToPrinter")}
                </Button>
                {!bridgeConnected && <p className="mt-1 text-xs text-warning">{t("codes.bridgeRequired")}</p>}
              </div>
              <div className="border-t border-border pt-3">
                <Button variant="secondary" className="w-full" onClick={calibration} disabled={!!busy || grid.labelsPerPage === 0}>
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {t("codes.calibration")}
                </Button>
                <p className="mt-1 text-xs text-foreground-muted">{t("codes.calibrationHint")}</p>
              </div>
              <Button variant="ghost" onClick={goQueue}>{t("codes.ovViewQueue")}</Button>
            </div>
          </Card>
        </div>
      </div>

      {printable && (
        <PrintableSheet labels={labels} mode={mode} layout={layout} />
      )}
    </div>
  );
}

/**
 * Browser-print fallback sheet at true physical size. Rendered only while
 * printing; @media print hides the app and shows this sheet at 100%.
 */
function PrintableSheet({ labels, mode, layout }: { labels: SelectedProduct[]; mode: PrintMode; layout: PrintLayout }) {
  const grid = computeGrid(layout);
  const page = pageSizeMm(layout);
  const perPage = Math.max(1, grid.labelsPerPage);
  const pages: SelectedProduct[][] = [];
  for (let i = 0; i < labels.length; i += perPage) pages.push(labels.slice(i, i + perPage));
  const PX_PER_MM = 96 / 25.4;
  return (
    <div id="codes-print-area" aria-hidden="true">
      <style>{`
        #codes-print-area { display: none; }
        @media print {
          body * { visibility: hidden; }
          #codes-print-area, #codes-print-area * { visibility: visible; }
          #codes-print-area { display: block; position: absolute; inset: 0; }
          @page { size: ${page.widthMm}mm ${page.heightMm}mm; margin: 0; }
        }
      `}</style>
      {pages.map((pageLabels, pi) => (
        <div
          key={pi}
          className="relative bg-white"
          style={{
            width: `${page.widthMm}mm`,
            height: `${page.heightMm}mm`,
            pageBreakAfter: pi < pages.length - 1 ? "always" : "auto",
            overflow: "hidden",
          }}
        >
          {pageLabels.map((item, i) => {
            const col = grid.columns ? i % grid.columns : 0;
            const row = grid.columns ? Math.floor(i / grid.columns) : 0;
            return (
              <div
                key={i}
                className="absolute"
                style={{
                  left: `${layout.marginLeftMm + col * (layout.labelWidthMm + layout.gapXMm)}mm`,
                  top: `${layout.marginTopMm + row * (layout.labelHeightMm + layout.gapYMm)}mm`,
                }}
              >
                <LabelArt item={item} mode={mode} layout={layout} scale={PX_PER_MM} />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

