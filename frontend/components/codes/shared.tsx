"use client";

import { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import { clsx } from "clsx";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { Badge, EmptyState } from "@/components/ui/Bits";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ApiError } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import { mmToInch, inchToMm, round2, estimateQrMm, type PrintLayout, type PrintMode, type SelectedProduct } from "./logic";

// ------------------------------------------------------------ blob downloads
// lib/api.ts parses JSON only, so PDF/CSV downloads use fetch directly with
// credentials (same-origin cookie auth, like the <a href="/api/.../pdf">
// downloads elsewhere in the app) and save the blob via an object URL.

export async function fetchBlob(
  path: string,
  init?: { method?: string; body?: unknown; signal?: AbortSignal }
): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? "GET",
      credentials: "include",
      signal: init?.signal,
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError("Network error — check your connection and try again", 0);
  }
  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = (await res.clone().json()) as { error?: string };
      if (body?.error) message = body.error;
    } catch {
      // not JSON — keep statusText
    }
    throw new ApiError(message, res.status);
  }
  return res.blob();
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function downloadFromApi(path: string, filename: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }) {
  saveBlob(await fetchBlob(path, init), filename);
}

// ------------------------------------------------------------------- helpers

export function fmtDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function useAsyncData<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({
    key: "",
    data: null,
    error: null,
  });
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  const key = `${JSON.stringify(deps)}#${nonce}`;
  useEffect(() => {
    let cancelled = false;
    fnRef
      .current()
      .then((result) => {
        if (!cancelled) setState({ key, data: result, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState((prev) => ({ key, data: prev.data, error: err instanceof ApiError ? err.message : "" }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return {
    data: state.data,
    loading: state.key !== key,
    error: state.key === key ? state.error : null,
    reload: () => setNonce((n) => n + 1),
  };
}

export function SectionState({
  loading,
  error,
  empty,
  emptyTitle,
  emptyHint,
  onRetry,
  children,
}: {
  loading: boolean;
  error: string | null;
  empty?: boolean;
  emptyTitle?: string;
  emptyHint?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  if (loading) {
    return (
      <p className="flex items-center justify-center gap-2 py-12 text-sm text-foreground-muted" role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {t("codes.loadingSection")}
      </p>
    );
  }
  if (error !== null) {
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center" role="alert">
        <AlertTriangle className="h-6 w-6 text-danger" aria-hidden="true" />
        <p className="max-w-md text-sm text-foreground">{error || t("codes.errors.loadSection")}</p>
        {onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            {t("codes.retry")}
          </Button>
        )}
      </div>
    );
  }
  if (empty) return <EmptyState title={emptyTitle ?? t("codes.empty")} hint={emptyHint} />;
  return <>{children}</>;
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPage,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label={t("codes.pageOf", { page, pages: totalPages })} className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-foreground-muted">{t("codes.showing", { from, to, total })}</p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" className="px-3 py-1.5" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t("codes.previous")}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {t("codes.previous")}
        </Button>
        <span className="text-xs font-medium text-foreground" aria-live="polite">
          {t("codes.pageOf", { page, pages: totalPages })}
        </span>
        <Button variant="secondary" className="px-3 py-1.5" disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label={t("codes.next")}>
          {t("codes.next")}
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}

export function ConfirmModal({
  title,
  body,
  confirmLabel,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal title={title} onClose={onClose} size="sm">
      <p className="text-sm leading-relaxed text-foreground/80">{body}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t("codes.cancel")}
        </Button>
        <Button variant="danger" onClick={onConfirm} disabled={busy}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

const STATUS_LABELS: Record<string, TranslationKey> = {
  ACTIVE: "codes.statusActive",
  DEACTIVATED: "codes.statusDeactivated",
  ARCHIVED: "codes.statusArchived",
  QUEUED: "codes.jobQueued",
  PENDING: "codes.jobPending",
  PROCESSING: "codes.jobProcessing",
  PRINTING: "codes.jobPrinting",
  SUBMITTED: "codes.jobSubmitted",
  PAUSED: "codes.jobPaused",
  COMPLETED: "codes.jobCompleted",
  FAILED: "codes.jobFailedStatus",
  CANCELLED: "codes.jobCancelled",
  CANCELED: "codes.jobCancelled",
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const { t } = useTranslation();
  if (!status) return <span className="text-foreground-muted">—</span>;
  const key = status.toUpperCase();
  const tone =
    key === "ACTIVE" || key === "COMPLETED"
      ? "good"
      : key === "FAILED" || key === "DEACTIVATED"
        ? "bad"
        : key === "PAUSED" || key === "QUEUED" || key === "PENDING"
          ? "warn"
          : key === "PROCESSING" || key === "PRINTING" || key === "SUBMITTED"
            ? "brand"
            : "neutral";
  const labelKey = STATUS_LABELS[key];
  return <Badge tone={tone}>{labelKey ? t(labelKey) : status}</Badge>;
}

// ------------------------------------------------------------ code canvases

export function BarcodePreview({ value, className }: { value: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !value) return;
    try {
      JsBarcode(canvas, value, { format: "CODE128", width: 1.4, height: 36, displayValue: false, margin: 2 });
    } catch {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, [value]);
  if (!value) return <span className="text-foreground-muted">—</span>;
  return <canvas ref={ref} className={clsx("max-w-full bg-white", className)} role="img" aria-label={value} />;
}

export function QrPreview({
  value,
  className,
  sizePx,
}: {
  value: string;
  className?: string;
  sizePx?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !value) return;
    // 4-module quiet zone, pure black on white, EC Q for short payloads —
    // same as the PDF label engine so preview == print.
    QRCode.toCanvas(canvas, value, {
      width: 320,
      margin: 4,
      errorCorrectionLevel: value.length <= 80 ? "Q" : "M",
      color: { dark: "#000000", light: "#ffffff" },
    }).catch(() => undefined);
  }, [value]);
  if (!value) return <span className="text-foreground-muted">—</span>;
  return (
    <canvas
      ref={ref}
      className={clsx("bg-white", className)}
      style={sizePx ? { width: sizePx, height: sizePx } : undefined}
      role="img"
      aria-label={value}
    />
  );
}

/**
 * One label's artwork, sized in real millimetres × `scale` px/mm. Used by
 * the scaled page preview (scale < 4) and the browser-print sheet
 * (scale = 96/25.4, i.e. CSS mm at 100%).
 */
export function LabelArt({
  item,
  mode,
  layout,
  scale,
  qrValue,
}: {
  item: SelectedProduct;
  mode: PrintMode;
  layout: PrintLayout;
  scale: number;
  qrValue?: string;
}) {
  const show = layout.show;
  const barcodeValue = item.barcode || item.nfsCode || "";
  const showBarcode = (mode === "barcode" || mode === "both" || mode === "full") && item.barcodeOn && !!barcodeValue;
  const qrVal = qrValue || item.nfsCode || item.barcode || "";
  const showQr = (mode === "qr" || mode === "both" || mode === "full") && item.qrOn && !!qrVal;
  const w = layout.labelWidthMm * scale;
  const h = layout.labelHeightMm * scale;
  const pad = Math.max(1, layout.paddingMm * scale);
  const font = Math.max(5, Math.min(13, h * 0.11));
  const small = Math.max(4.5, font * 0.82);
  // Printed QR size from the same formula as the PDF engine.
  const qrPx = estimateQrMm(layout, mode) * scale;
  const nameLine = show.name && item.name ? (
    <div className="w-full truncate" style={{ fontSize: font, fontWeight: 600 }}>{item.name}</div>
  ) : null;
  const skuLine = (show.sku && item.sku) || (show.variant && item.variant) ? (
    <div className="w-full truncate" style={{ fontSize: small }}>
      {[show.sku ? item.sku : null, show.variant ? item.variant : null].filter(Boolean).join(" · ")}
    </div>
  ) : null;
  const nfsPrice = (
    <div className="flex w-full items-center justify-center gap-2">
      {show.nfs && item.nfsCode && (
        <span className="font-mono" style={{ fontSize: font, fontWeight: 700 }}>{item.nfsCode}</span>
      )}
      {show.price && item.price != null && <span style={{ fontSize: font, fontWeight: 600 }}>{item.price}</span>}
    </div>
  );
  const barcodeBlock = showBarcode ? (
    <>
      <BarcodePreview value={barcodeValue} className="min-h-0 w-full flex-1 object-contain" />
      {show.barcodeText && (
        <div className="font-mono" style={{ fontSize: small }}>{barcodeValue}</div>
      )}
    </>
  ) : null;
  return (
    <div
      className="flex flex-col items-center justify-center overflow-hidden bg-white text-center text-black"
      style={{
        width: w,
        height: h,
        padding: pad,
        border: layout.border ? "1px solid #9ca3af" : "1px solid transparent",
        transform: layout.rotation ? `rotate(${layout.rotation}deg)` : undefined,
        lineHeight: 1.15,
      }}
    >
      {layout.header && <div style={{ fontSize: small, fontWeight: 600 }}>{layout.header}</div>}
      {show.logo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/logo.png" alt="" style={{ height: h * 0.18, objectFit: "contain" }} />
      )}
      {showQr && showBarcode ? (
        // Both: QR gets a full-height right column (big, scannable);
        // name/barcode/text stack in the left column. Mirrors PDF labels.
        <div className="flex min-h-0 w-full flex-1 items-stretch" style={{ gap: 1.5 * scale }}>
          <div className="flex min-w-0 flex-1 flex-col items-center justify-center">
            {nameLine}
            {barcodeBlock}
            {nfsPrice}
            {skuLine}
          </div>
          <div className="flex shrink-0 items-center">
            <QrPreview value={qrVal} sizePx={qrPx} />
          </div>
        </div>
      ) : showQr ? (
        <>
          {nameLine}
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <QrPreview value={qrVal} sizePx={qrPx} />
          </div>
          {nfsPrice}
          {skuLine}
        </>
      ) : (
        <>
          {nameLine}
          {skuLine}
          <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center">{barcodeBlock}</div>
          {nfsPrice}
        </>
      )}
      {layout.footer && <div style={{ fontSize: small }}>{layout.footer}</div>}
    </div>
  );
}

// -------------------------------------------------------------- form fields

export const inputCls =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-foreground/40 focus:outline-none focus:ring-2 focus:ring-brand disabled:opacity-50";
export const labelCls = "text-xs font-medium text-foreground-muted";

export function NumField({
  label,
  valueMm,
  unit,
  onChangeMm,
  min = 0,
  step,
}: {
  label: string;
  valueMm: number;
  unit: "mm" | "inch";
  onChangeMm: (mm: number) => void;
  min?: number;
  step?: number;
}) {
  const display = unit === "mm" ? valueMm : mmToInch(valueMm);
  const [text, setText] = useState<string>(String(round2(display)));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(round2(unit === "mm" ? valueMm : mmToInch(valueMm))));
  }, [valueMm, unit]);
  return (
    <label className="flex flex-col gap-1">
      <span className={labelCls}>
        {label} ({unit === "mm" ? "mm" : "in"})
      </span>
      <input
        type="number"
        inputMode="decimal"
        className={inputCls}
        value={text}
        min={unit === "mm" ? min : round2(mmToInch(min))}
        step={step ?? (unit === "mm" ? 0.5 : 0.05)}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          setText(String(round2(unit === "mm" ? valueMm : mmToInch(valueMm))));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const parsed = Number.parseFloat(e.target.value);
          if (Number.isFinite(parsed)) onChangeMm(unit === "mm" ? parsed : inchToMm(parsed));
        }}
      />
    </label>
  );
}

export function PlainNumField({
  label,
  value,
  onChange,
  min = 0,
  max,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={labelCls}>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        className={inputCls}
        value={value}
        min={min}
        max={max}
        step={1}
        onChange={(e) => {
          const parsed = Number.parseInt(e.target.value, 10);
          onChange(Number.isFinite(parsed) ? parsed : min);
        }}
      />
    </label>
  );
}
