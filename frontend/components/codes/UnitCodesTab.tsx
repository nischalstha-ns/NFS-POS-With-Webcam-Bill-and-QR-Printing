"use client";

// Unique QR per piece (audit 64): every physical item has its own code
// (NFS-001-0007). Sold units leave the available list automatically.
import { useEffect, useRef, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { api, ApiError } from "@/lib/api";
import { Pagination, QrPreview, SectionState, StatusBadge, inputCls, useAsyncData } from "./shared";

interface UnitRow {
  id: number;
  code: string;
  status: string;
  variantLabel: string | null;
  printedAt: string | null;
  product: { id: number; name: string; nfsCode: string | null } | null;
}
interface UnitsResponse {
  units: UnitRow[];
  total: number;
  totalPages: number;
  summary: {
    byStatus: Record<string, number>;
    total: number;
    mismatchCount: number;
    missingTotal: number;
    excessTotal: number;
    mismatches: { productName: string; variantLabel: string | null; stock: number; existing: number; missing: number; excess: number }[];
  };
}
interface Preview {
  missingTotal: number;
  excessTotal: number;
  productsNeeding: number;
}

const STATUSES = ["", "AVAILABLE", "SOLD", "RETURNED", "DAMAGED"] as const;

export function UnitCodesTab({ goQueue }: { goQueue: () => void }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  // Bulk generate: product + optional variant + quantity, one click.
  const [bulkQuery, setBulkQuery] = useState("");
  const [bulkResults, setBulkResults] = useState<{ id: number; name: string; nfsCode: string | null; stock: number; variants?: { id: number; size: string | null; color: string | null; customValue: string | null; stock: number }[] }[]>([]);
  const [bulkProduct, setBulkProduct] = useState<(typeof bulkResults)[number] | null>(null);
  const [bulkVariantId, setBulkVariantId] = useState("");
  const [bulkQty, setBulkQty] = useState(10);
  const [bulkProgress, setBulkProgress] = useState<number | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (!bulkQuery.trim() || bulkProduct) return;
    searchTimer.current = setTimeout(() => {
      api.get<{ items: typeof bulkResults }>(`/products?q=${encodeURIComponent(bulkQuery.trim())}&page=1&pageSize=10`)
        .then((r) => setBulkResults(r.items ?? []))
        .catch(() => setBulkResults([]));
    }, 250);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [bulkQuery, bulkProduct]);

  async function bulkGenerate() {
    if (!bulkProduct || bulkQty < 1) return;
    setBusy(true);
    setBulkProgress(0);
    try {
      // Chunk large batches so progress moves and one failure is clear.
      const allIds: number[] = [];
      let done = 0;
      while (done < bulkQty) {
        const chunk = Math.min(500, bulkQty - done);
        const r = await api.post<{ generated: number; unitIds: number[] }>("/codes/units/generate", {
          productId: bulkProduct.id,
          variantId: bulkVariantId ? Number(bulkVariantId) : undefined,
          quantity: chunk,
        });
        allIds.push(...(r.unitIds ?? []));
        done += r.generated;
        setBulkProgress(Math.round((done / bulkQty) * 100));
      }
      setSelected(new Set(allIds));
      show(t("codes.unitBulkDone", { count: done }), "success");
      setStatus("AVAILABLE");
      setSearch(bulkProduct.nfsCode ?? bulkProduct.name);
      setPage(1);
      data.reload();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codes.unitFailed"), "error");
    } finally {
      setBusy(false);
      setBulkProgress(null);
    }
  }

  const data = useAsyncData(
    () =>
      api.get<UnitsResponse>(
        `/codes/units?page=${page}&pageSize=50${status ? `&status=${status}` : ""}${search ? `&search=${encodeURIComponent(search)}` : ""}`
      ),
    [page, status, search]
  );

  async function loadPreview() {
    setBusy(true);
    try {
      setPreview(await api.get<Preview>("/codes/units/backfill-preview"));
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codes.unitFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function backfill() {
    setBusy(true);
    try {
      const r = await api.post<{ generated: number }>("/codes/units/backfill", {});
      show(t("codes.unitBackfillDone", { count: r.generated }), "success");
      setPreview(null);
      data.reload();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codes.unitFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function printSelected() {
    if (selected.size === 0) return;
    setBusy(true);
    try {
      const r = await api.post<{ labels: number }>("/codes/units/print", { unitIds: [...selected] });
      show(t("codes.unitPrintQueued", { count: r.labels }), "success");
      setSelected(new Set());
      data.reload();
      goQueue();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codes.unitFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  const summary = data.data?.summary;
  const units = data.data?.units ?? [];
  const toggle = (id: number, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <h2 className="text-base font-semibold text-foreground">{t("codes.unitTitle")}</h2>
        <p className="mt-1 text-sm text-foreground-muted">{t("codes.unitHint")}</p>
        {summary && (
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            {STATUSES.slice(1).map((s) => (
              <span key={s} className="rounded-full bg-surface-muted px-3 py-1">
                {t(`codes.unitStatus${s}` as "codes.unitStatusAVAILABLE")}: <strong>{summary.byStatus[s] ?? 0}</strong>
              </span>
            ))}
            <span className="rounded-full bg-surface-muted px-3 py-1">
              {t("codes.unitMismatch")}: <strong>{summary.mismatchCount}</strong>
            </span>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={loadPreview} disabled={busy}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            {t("codes.unitBackfillPreview")}
          </Button>
          {preview && (
            <>
              <span className="text-sm text-foreground-muted">
                {t("codes.unitBackfillCount", { count: preview.missingTotal, products: preview.productsNeeding })}
              </span>
              <Button onClick={backfill} disabled={busy || preview.missingTotal === 0}>
                {t("codes.unitBackfillGenerate")}
              </Button>
            </>
          )}
          {selected.size > 0 && (
            <Button variant="secondary" onClick={() => setSelected(new Set())} disabled={busy}>
              {t("codes.unitClearSelection")}
            </Button>
          )}
          <Button onClick={printSelected} disabled={busy || selected.size === 0}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t("codes.unitPrintSelected", { count: selected.size })}
          </Button>
        </div>
        {summary && summary.mismatches.length > 0 && (
          <div className="mt-4 rounded-xl bg-warning/10 p-3 text-sm">
            <p className="font-medium">{t("codes.unitMismatchTitle")}</p>
            <ul className="mt-1 list-disc pl-5 text-foreground-muted">
              {summary.mismatches.slice(0, 10).map((m, i) => (
                <li key={i}>
                  {m.productName}
                  {m.variantLabel ? ` (${m.variantLabel})` : ""} — {t("codes.unitMismatchLine", {
                    stock: m.stock, existing: m.existing, missing: m.missing, excess: m.excess,
                  })}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <Card className="p-4">
        <h2 className="text-base font-semibold text-foreground">{t("codes.unitBulkTitle")}</h2>
        <p className="mt-1 text-sm text-foreground-muted">{t("codes.unitBulkHint")}</p>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="relative flex min-w-64 flex-1 flex-col gap-1 text-xs text-foreground-muted">
            {t("codes.unitBulkProduct")}
            <input
              value={bulkProduct ? `${bulkProduct.name} (${bulkProduct.nfsCode ?? bulkProduct.id})` : bulkQuery}
              onChange={(e) => { setBulkProduct(null); setBulkVariantId(""); setBulkQuery(e.target.value); if (!e.target.value.trim()) setBulkResults([]); }}
              placeholder={t("codes.unitBulkProduct")}
              className={inputCls}
              aria-label={t("codes.unitBulkProduct")}
            />
            {bulkResults.length > 0 && !bulkProduct && (
              <ul className="absolute inset-x-0 top-full z-20 mt-1 rounded-xl border border-border bg-surface shadow-lg">
                {bulkResults.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-surface-muted"
                      onClick={() => { setBulkProduct(r); setBulkResults([]); if (r.stock > 0) setBulkQty(Math.min(5000, Math.floor(r.stock))); }}
                    >
                      <span>{r.name} <span className="font-mono text-xs text-foreground-muted">{r.nfsCode ?? ""}</span></span>
                      <span className="text-xs text-foreground-muted">{r.stock}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </label>
          {bulkProduct?.variants && bulkProduct.variants.length > 0 && (
            <label className="flex flex-col gap-1 text-xs text-foreground-muted">
              {t("codes.unitBulkVariant")}
              <select value={bulkVariantId} onChange={(e) => setBulkVariantId(e.target.value)} className={inputCls} aria-label={t("codes.unitBulkVariant")}>
                <option value="">—</option>
                {bulkProduct.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {[v.size, v.color, v.customValue].filter(Boolean).join(" · ") || v.id} ({v.stock})
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1 text-xs text-foreground-muted">
            {t("codes.unitBulkQty")}
            <input
              type="number" min={1} max={5000} value={bulkQty}
              onChange={(e) => setBulkQty(Math.max(1, Math.min(5000, Number.parseInt(e.target.value, 10) || 1)))}
              className={`${inputCls} w-28`}
              aria-label={t("codes.unitBulkQty")}
            />
          </label>
          <Button onClick={bulkGenerate} disabled={busy || !bulkProduct}>
            {t("codes.unitBulkGenerate", { count: bulkQty })}
          </Button>
        </div>
        {bulkProgress != null && (
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={bulkProgress} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-brand transition-all" style={{ width: `${bulkProgress}%` }} />
          </div>
        )}
      </Card>

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder={t("codes.unitSearch")}
            className={`${inputCls} min-w-56 flex-1`}
            aria-label={t("codes.unitSearch")}
          />
          <select
            value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            className={inputCls}
            aria-label={t("codes.unitStatusFilter")}
          >
            {STATUSES.map((s) => (
              <option key={s || "all"} value={s}>
                {s ? t(`codes.unitStatus${s}` as "codes.unitStatusAVAILABLE") : t("codes.unitStatusAll")}
              </option>
            ))}
          </select>
        </div>
        <SectionState loading={data.loading} error={data.error} empty={units.length === 0} emptyTitle={t("codes.unitEmpty")} onRetry={data.reload}>
          <div className="codes-scroll-x">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-foreground-muted">
                  <th className="py-2 pr-2">
                    <input
                      type="checkbox"
                      aria-label={t("codes.unitSelectAllPage")}
                      title={t("codes.unitSelectAllPage")}
                      checked={units.filter((u) => u.status !== "SOLD" && u.status !== "DAMAGED").length > 0 && units.filter((u) => u.status !== "SOLD" && u.status !== "DAMAGED").every((u) => selected.has(u.id))}
                      onChange={(e) => {
                        const ids = units.filter((u) => u.status !== "SOLD" && u.status !== "DAMAGED").map((u) => u.id);
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) ids.forEach((id) => next.add(id));
                          else ids.forEach((id) => next.delete(id));
                          return next;
                        });
                      }}
                    />
                  </th>
                  <th className="py-2 pr-3">{t("codes.unitCode")}</th>
                  <th className="py-2 pr-3">{t("codes.unitProduct")}</th>
                  <th className="py-2 pr-3">{t("codes.unitStatusFilter")}</th>
                  <th className="py-2">{t("codes.unitQr")}</th>
                </tr>
              </thead>
              <tbody>
                {units.map((u) => (
                  <tr key={u.id} className="border-b border-border/60">
                    <td className="py-2 pr-2">
                      <input
                        type="checkbox"
                        checked={selected.has(u.id)}
                        disabled={u.status === "SOLD" || u.status === "DAMAGED"}
                        onChange={(e) => toggle(u.id, e.target.checked)}
                        aria-label={u.code}
                      />
                    </td>
                    <td className="py-2 pr-3 font-mono font-medium">{u.code}</td>
                    <td className="py-2 pr-3">
                      {u.product?.name ?? "—"}
                      {u.variantLabel ? <span className="ml-1.5 text-foreground-muted">({u.variantLabel})</span> : null}
                    </td>
                    <td className="py-2 pr-3"><StatusBadge status={u.status} /></td>
                    <td className="py-2"><QrPreview value={u.code} className="h-12 w-12" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={data.data?.totalPages ?? 1} total={data.data?.total ?? 0} pageSize={50} onPage={setPage} />
        </SectionState>
      </Card>
    </div>
  );
}
