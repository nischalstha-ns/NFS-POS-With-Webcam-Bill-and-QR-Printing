"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ScanBarcode, Smartphone, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { CameraScannerModal } from "@/components/CameraScannerModal";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/components/I18nProvider";
import { api, ApiError } from "@/lib/api";
import { formatMoney, round2 } from "@/lib/format";
import {
  clampReturnQty,
  unitAlreadyQueued,
  type ExchangeScanResult,
  type ExchangeScanView,
} from "@/lib/exchangeScan";

// A single line the cashier has queued to return, flattened across invoices.
export interface ReturnDraftLine {
  invoiceId: number;
  invoiceNumber: string;
  invoiceItemId: number;
  productId: number;
  name: string;
  quantity: number;
  maxQuantity: number;
  unitPaid: number;
  refundAmount: number;
  unitCodes?: string[];
  condition?: "GOOD" | "DAMAGED";
}

type Row = {
  invoiceItemId: number;
  productId: number;
  name: string;
  variantLabel?: string | null;
  returnable: number;
  unitPaid: number;
  qty: number;
  refund: string;
  unitCodes: string[];
  condition: "GOOD" | "DAMAGED";
};

interface Props {
  sym: string;
  drafted: ReturnDraftLine[];
  onAdd: (lines: ReturnDraftLine[]) => void;
  /** Called once a bill is found, so the checkout page can attach the same
   * customer without a separate phone lookup — needed for the "Store
   * credit" refund option and "Use store credit" to become available. */
  onInvoiceFound?: (info: { customerPhone: string | null; customerName: string }) => void;
  /** Paired-phone scans routed to exchange (POS page toggles this). */
  phoneScanCode?: { code: string; seq: number } | null;
  phoneScanMode?: boolean;
  onPhoneScanModeChange?: (on: boolean) => void;
}

/**
 * Easy exchange by scan: bill QR (printed on every receipt), unique item
 * QR, product barcode/SKU/NFS, or typed bill number — via USB scanner
 * (types into the field + Enter), device camera, or paired phone.
 * The server finds the original bill/customer/price/validity and
 * pre-selects the scanned piece; cashier sets qty + condition and adds.
 * Difference (pay extra / refund cash / dena baki / udharo) settles on
 * this same bill through the normal payment step.
 */
export function ReturnPanel({
  sym,
  drafted,
  onAdd,
  onInvoiceFound,
  phoneScanCode,
  phoneScanMode = false,
  onPhoneScanModeChange,
}: Props) {
  const { show } = useToast();
  const { t } = useTranslation();
  const money = (n: number) => formatMoney(n, sym);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [view, setView] = useState<ExchangeScanView | null>(null);
  const [candidates, setCandidates] = useState<ExchangeScanView[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastPhoneSeq = useRef(0);

  const openView = useCallback(
    (v: ExchangeScanView) => {
      const next: Row[] = v.lines
        .filter((l) => l.returnable > 0)
        .map((l) => ({
          invoiceItemId: l.invoiceItemId,
          productId: l.productId,
          name: l.name,
          variantLabel: l.variantLabel,
          returnable: l.returnable,
          unitPaid: l.unitPaid,
          qty: clampReturnQty(l.preselectedQty, l.returnable),
          refund: l.preselectedQty > 0 ? String(round2(l.unitPaid * clampReturnQty(l.preselectedQty, l.returnable))) : "",
          unitCodes: l.unitCodes ?? [],
          condition: "GOOD" as const,
        }));
      if (next.length === 0) show(t("return.allReturned"), "info");
      setView(v);
      setCandidates([]);
      setRows(next);
      onInvoiceFound?.({ customerPhone: v.invoice.customerPhone ?? null, customerName: v.invoice.customerName });
    },
    [onInvoiceFound, show, t]
  );

  const lookup = useCallback(
    async (raw: string) => {
      const q = raw.trim();
      if (!q) return;
      setLoading(true);
      try {
        const result = await api.post<ExchangeScanResult>("/returns/scan", {
          code: q,
          drafted: drafted.map((d) => ({ invoiceId: d.invoiceId, invoiceItemId: d.invoiceItemId, quantity: d.quantity })),
        });
        if (result.kind === "unit" && unitAlreadyQueued(drafted, result.unitCode)) {
          show(t("return.alreadyQueued"), "error");
          return;
        }
        if (result.kind === "product" && result.candidates && result.candidates.length > 1) {
          setView(null);
          setRows([]);
          setCandidates(result.candidates);
          return;
        }
        if (result.invoice && result.lines && result.validity) {
          openView(result as ExchangeScanView);
          setQuery("");
        }
      } catch (err) {
        show(err instanceof ApiError ? err.message : t("return.lookupFailed"), "error");
        setView(null);
        setRows([]);
        setCandidates([]);
      } finally {
        setLoading(false);
        inputRef.current?.focus();
      }
    },
    [drafted, openView, show, t]
  );

  // Paired-phone scans routed here while exchange phone-scan mode is on.
  useEffect(() => {
    if (!phoneScanCode || phoneScanCode.seq === lastPhoneSeq.current) return;
    lastPhoneSeq.current = phoneScanCode.seq;
    void lookup(phoneScanCode.code);
  }, [phoneScanCode, lookup]);

  function setQty(id: number, qty: number) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.invoiceItemId !== id) return r;
        const q = clampReturnQty(qty, r.returnable);
        return { ...r, qty: q, refund: q === 0 ? "" : String(round2(r.unitPaid * q)) };
      })
    );
  }

  function addToReturn() {
    if (!view) return;
    const lines: ReturnDraftLine[] = rows
      .filter((r) => r.qty > 0)
      .map((r) => ({
        invoiceId: view.invoice.id,
        invoiceNumber: view.invoice.invoiceNumber,
        invoiceItemId: r.invoiceItemId,
        productId: r.productId,
        name: r.variantLabel ? `${r.name} (${r.variantLabel})` : r.name,
        quantity: r.qty,
        maxQuantity: r.returnable,
        unitPaid: r.unitPaid,
        refundAmount: round2(Math.min(Number(r.refund) || 0, r.unitPaid * r.qty)),
        ...(r.unitCodes.length ? { unitCodes: r.unitCodes.slice(0, Math.ceil(r.qty)) } : {}),
        condition: r.condition,
      }));
    if (lines.length === 0) {
      show(t("return.setQtyFirst"), "error");
      return;
    }
    onAdd(lines);
    setView(null);
    setRows([]);
    setQuery("");
    // Ready for the next piece: focus straight back to the scan field.
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Field
            ref={inputRef}
            label={t("return.scanLabel")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("return.scanPlaceholder")}
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void lookup(query);
              }
            }}
          />
        </div>
        <Button type="button" variant="secondary" onClick={() => setCameraOpen(true)} aria-label={t("return.cameraScan")} title={t("return.cameraScan")}>
          <Camera className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void lookup(query)}
          disabled={loading || !query.trim()}
          aria-label={t("return.findBill")}
        >
          <ScanBarcode className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="-mt-1 flex-1 text-xs leading-snug text-foreground-muted">{t("return.scanHint")}</p>
        {onPhoneScanModeChange && (
          <button
            type="button"
            aria-pressed={phoneScanMode}
            onClick={() => onPhoneScanModeChange(!phoneScanMode)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              phoneScanMode ? "border-brand bg-brand text-brand-foreground" : "border-border text-foreground/70 hover:bg-surface-muted"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            {phoneScanMode ? t("return.phoneScanOn") : t("return.phoneScanOff")}
          </button>
        )}
      </div>

      {candidates.length > 1 && (
        <div className="rounded-lg border border-border p-3">
          <p className="mb-2 text-xs font-medium text-foreground/60">{t("return.pickBill")}</p>
          <div className="flex flex-col gap-1.5">
            {candidates.map((c) => (
              <button
                key={c.invoice.id}
                type="button"
                onClick={() => openView(c)}
                className="rounded-lg border border-border bg-surface px-3 py-2 text-left text-sm hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <span className="font-medium">{c.invoice.invoiceNumber}</span>
                <span className="text-foreground/60">
                  {" "}· {c.invoice.customerName} · {new Date(c.invoice.createdAt).toLocaleDateString()} · {money(c.invoice.totalAmount)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {view && rows.length > 0 && (
        <div className="rounded-lg border border-border p-3">
          <p className="text-sm font-medium text-foreground">
            {t("return.foundBill", {
              invoice: view.invoice.invoiceNumber,
              customer: view.invoice.customerName,
              date: new Date(view.invoice.createdAt).toLocaleDateString(),
            })}
          </p>
          <p className={`mb-2 mt-0.5 text-xs font-medium ${view.validity.expired ? "text-danger" : "text-success"}`}>
            {view.validity.unlimited
              ? t("return.validityUnlimited")
              : view.validity.expired
                ? t("return.validityExpired", { days: view.validity.days, age: view.validity.ageDays })
                : t("return.validityOk", { days: view.validity.daysLeft ?? 0 })}
          </p>
          <p className="mb-2 text-xs font-medium text-foreground/60">{t("return.setQtyPrompt", { invoice: view.invoice.invoiceNumber })}</p>
          <div className="flex flex-col gap-2">
            {rows.map((r) => (
              <div key={r.invoiceItemId} className="flex flex-wrap items-center gap-2">
                <span className="min-w-28 flex-1 truncate text-sm text-foreground/80" title={r.name}>
                  {r.name}
                  {r.variantLabel ? <span className="text-xs text-foreground/40"> ({r.variantLabel})</span> : null}
                  {r.unitCodes.length > 0 && <span className="block text-[11px] text-foreground/40">{r.unitCodes.join(", ")}</span>}
                </span>
                <span className="whitespace-nowrap text-xs text-foreground/40">{t("return.of", { count: r.returnable })}</span>
                <input
                  type="number"
                  min={0}
                  max={r.returnable}
                  value={r.qty || ""}
                  onChange={(e) => setQty(r.invoiceItemId, Number(e.target.value) || 0)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addToReturn();
                    }
                  }}
                  aria-label={t("return.quantityAria", { name: r.name })}
                  placeholder="0"
                  className="w-14 rounded-lg border border-border bg-surface px-2 py-1.5 text-right text-sm text-foreground"
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  disabled={r.qty === 0}
                  value={r.refund}
                  onChange={(e) => setRows((prev) => prev.map((x) => (x.invoiceItemId === r.invoiceItemId ? { ...x, refund: e.target.value } : x)))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addToReturn();
                    }
                  }}
                  aria-label={t("return.refundAria", { name: r.name })}
                  placeholder={money(0)}
                  title={t("return.refundTitle")}
                  className="w-20 rounded-lg border border-border bg-surface px-2 py-1.5 text-right text-sm text-foreground disabled:opacity-50"
                />
                <select
                  aria-label={`${t("return.condition")} — ${r.name}`}
                  value={r.condition}
                  disabled={r.qty === 0}
                  onChange={(e) =>
                    setRows((prev) =>
                      prev.map((x) => (x.invoiceItemId === r.invoiceItemId ? { ...x, condition: e.target.value as Row["condition"] } : x))
                    )
                  }
                  className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-foreground disabled:opacity-50"
                >
                  <option value="GOOD">{t("return.conditionGood")}</option>
                  <option value="DAMAGED">{t("return.conditionDamaged")}</option>
                </select>
              </div>
            ))}
          </div>
          <Button type="button" variant="secondary" className="mt-3 w-full" onClick={addToReturn}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            {t("return.addToReturn")} · {t("return.scanAnother")}
          </Button>
        </div>
      )}

      {cameraOpen && (
        <CameraScannerModal
          onClose={() => {
            setCameraOpen(false);
            inputRef.current?.focus();
          }}
          onScan={(code) => {
            setCameraOpen(false);
            setQuery(code);
            void lookup(code);
          }}
        />
      )}
    </div>
  );
}
