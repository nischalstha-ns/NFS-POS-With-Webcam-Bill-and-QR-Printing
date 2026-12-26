"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Eye, History, Printer, RefreshCw, ScanEye, Trash2 } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useRovingNavigation } from "@/hooks/useKeyboard";
import { api, ApiError, describeApiError } from "@/lib/api";
import { productImageSrc } from "@/lib/productImage";
import {
  CODE_TYPES,
  DEFAULT_LAYOUT,
  normalizeCodeRow,
  normalizePaged,
  type CodeRow,
  type SelectedProduct,
} from "./logic";
import {
  BarcodePreview,
  ConfirmModal,
  LabelArt,
  Pagination,
  QrPreview,
  SectionState,
  StatusBadge,
  fmtDate,
  inputCls,
  labelCls,
  useAsyncData,
} from "./shared";

export function rowToSelected(row: CodeRow): SelectedProduct {
  return {
    productId: row.productId,
    nfsCode: row.nfsCode,
    name: row.name,
    sku: row.sku,
    barcode: row.barcode,
    imageFile: row.imageFile,
    price: row.price,
    variant: row.variant,
    copies: 1,
    barcodeOn: true,
    qrOn: true,
  };
}

const SORTS = ["newest", "oldest", "nameAsc", "nameDesc", "nfsAsc", "nfsDesc", "lastPrinted"] as const;

export function AllCodesTab({
  selection,
  onToggle,
  onSetMany,
  onClearSelection,
  goPrint,
  showHistory,
}: {
  selection: SelectedProduct[];
  onToggle: (item: SelectedProduct, selected: boolean) => void;
  onSetMany: (items: SelectedProduct[]) => void;
  onClearSelection: () => void;
  goPrint: () => void;
  showHistory: (productId: number) => void;
}) {
  const { t } = useTranslation();
  const { ref: tableNavRef, onKeyDown: tableNavKeyDown } = useRovingNavigation({ itemSelector: "[data-kb-row]", orientation: "rows" });
  const { show } = useToast();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<string>("newest");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [allFiltered, setAllFiltered] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [detail, setDetail] = useState<CodeRow | null>(null);
  const [preview, setPreview] = useState<CodeRow | null>(null);
  const [regenerating, setRegenerating] = useState<CodeRow | null>(null);
  const [regenBusy, setRegenBusy] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [searchInput]);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (status) params.set("status", status);
    if (type) params.set("type", type);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    params.set("sort", sort);
    return params;
  }, [search, status, type, dateFrom, dateTo, sort]);

  const list = useAsyncData(async () => {
    const params = new URLSearchParams(query);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    return normalizePaged(await api.get<unknown>(`/codes/list?${params}`), normalizeCodeRow, page, pageSize);
  }, [query.toString(), page, pageSize]);

  const rows = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const selectedIds = useMemo(() => new Set(selection.map((s) => s.productId)), [selection]);
  const pageSelectedCount = rows.filter((r) => selectedIds.has(r.productId)).length;
  const allPageSelected = rows.length > 0 && pageSelectedCount === rows.length;

  function resetFilters() {
    setSearchInput("");
    setSearch("");
    setStatus("");
    setType("");
    setDateFrom("");
    setDateTo("");
    setSort("newest");
    setPage(1);
    setAllFiltered(false);
  }

  async function selectAllFiltered() {
    setSelectingAll(true);
    try {
      const collected: SelectedProduct[] = [];
      const size = 100;
      let p = 1;
      let fetchedTotal = total;
      while (collected.length < fetchedTotal && collected.length < 10000) {
        const params = new URLSearchParams(query);
        params.set("page", String(p));
        params.set("pageSize", String(size));
        const result = normalizePaged(await api.get<unknown>(`/codes/list?${params}`), normalizeCodeRow, p, size);
        fetchedTotal = result.total;
        if (result.items.length === 0) break;
        collected.push(...result.items.map(rowToSelected));
        p += 1;
      }
      onSetMany(collected);
      setAllFiltered(true);
      show(t("codes.selectedCount", { count: collected.length }), "success");
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setSelectingAll(false);
    }
  }

  async function regenerate() {
    if (!regenerating) return;
    setRegenBusy(true);
    try {
      const res = await api.post<{ nfsCode?: string; code?: string }>(`/codes/products/${regenerating.productId}/regenerate`, {
        confirm: true,
      });
      show(t("codes.regenerated", { code: res.nfsCode ?? res.code ?? "" }), "success");
      setRegenerating(null);
      list.reload();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codes.errors.generic"), "error");
    } finally {
      setRegenBusy(false);
    }
  }

  const sortLabel = (s: (typeof SORTS)[number]) =>
    t(
      s === "newest"
        ? "codes.sortNewest"
        : s === "oldest"
          ? "codes.sortOldest"
          : s === "nameAsc"
            ? "codes.sortNameAsc"
            : s === "nameDesc"
              ? "codes.sortNameDesc"
              : s === "nfsAsc"
                ? "codes.sortNfsAsc"
                : s === "nfsDesc"
                  ? "codes.sortNfsDesc"
                  : "codes.sortLastPrinted"
    );

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <label className="col-span-2 flex flex-col gap-1">
            <span className={labelCls}>{t("shell.search")}</span>
            <input
              className={inputCls}
              value={searchInput}
              placeholder={t("codes.searchPlaceholder")}
              onChange={(e) => setSearchInput(e.target.value)}
              type="search"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.filterStatus")}</span>
            <select className={inputCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); setAllFiltered(false); }}>
              <option value="">{t("codes.all")}</option>
              <option value="ACTIVE">{t("codes.statusActive")}</option>
              <option value="DEACTIVATED">{t("codes.statusDeactivated")}</option>
              <option value="ARCHIVED">{t("codes.statusArchived")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.filterType")}</span>
            <select className={inputCls} value={type} onChange={(e) => { setType(e.target.value); setPage(1); setAllFiltered(false); }}>
              <option value="">{t("codes.all")}</option>
              {CODE_TYPES.map((ct) => (
                <option key={ct} value={ct}>{ct}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.dateFrom")}</span>
            <input type="date" className={inputCls} value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.dateTo")}</span>
            <input type="date" className={inputCls} value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.sort")}</span>
            <select className={inputCls} value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
              {SORTS.map((s) => (
                <option key={s} value={s}>{sortLabel(s)}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.perPage")}</span>
            <select className={inputCls} value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
              {[10, 25, 50, 100].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
          <div className="flex items-end gap-2">
            <Button variant="secondary" onClick={resetFilters}>{t("codes.clearFilters")}</Button>
            <Button variant="ghost" onClick={list.reload} disabled={list.loading} aria-label={t("codes.refresh")}>
              <RefreshCw className={`h-4 w-4 ${list.loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </Card>

      {selection.length > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-brand/40 bg-brand-soft px-4 py-3 shadow-sm" role="region" aria-label={t("codes.selectedCount", { count: selection.length })}>
          <p className="text-sm font-semibold text-foreground">{t("codes.selectedCount", { count: selection.length })}</p>
          <p className="flex-1 text-xs text-foreground-muted">
            {allFiltered ? t("codes.selectionAllFilteredNote") : t("codes.selectionNote")}
          </p>
          <Button variant="secondary" className="px-3 py-1.5" onClick={() => { onClearSelection(); setAllFiltered(false); }}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {t("codes.clearSelection")}
          </Button>
          <Button className="px-3 py-1.5" onClick={goPrint}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {t("codes.goPrintCenter")}
          </Button>
        </div>
      )}

      <Card className="p-5">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className="text-xs text-foreground-muted">{t("codes.count", { count: total })}</span>
          {total > rows.length && (
            <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={selectAllFiltered} disabled={selectingAll}>
              {selectingAll ? t("codes.selectingAll") : t("codes.selectAllFiltered", { count: total })}
            </Button>
          )}
        </div>
        <SectionState
          loading={list.loading && !list.data}
          error={list.error}
          empty={!!list.data && rows.length === 0}
          emptyTitle={t("codes.empty")}
          onRetry={list.reload}
        >
          <div className="overflow-x-auto">
            <table ref={tableNavRef} onKeyDown={tableNavKeyDown} className="w-full min-w-[980px] text-left text-sm">
              <thead>
                <tr className="text-xs uppercase text-foreground/50">
                  <th className="py-2 pr-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[var(--brand,#15803d)]"
                      checked={allPageSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = pageSelectedCount > 0 && !allPageSelected;
                      }}
                      aria-label={t("codes.selectAllPage")}
                      onChange={(e) => {
                        setAllFiltered(false);
                        if (e.target.checked) onSetMany(rows.map(rowToSelected));
                        else rows.forEach((r) => onToggle(rowToSelected(r), false));
                      }}
                    />
                  </th>
                  <th className="py-2 pr-3">{t("codes.colNfs")}</th>
                  <th className="py-2 pr-3">{t("codes.colName")}</th>
                  <th className="py-2 pr-3">{t("codes.colSku")}</th>
                  <th className="py-2 pr-3">{t("codes.colBarcode")}</th>
                  <th className="py-2 pr-3">{t("codes.colPreview")}</th>
                  <th className="py-2 pr-3">{t("codes.colStatus")}</th>
                  <th className="py-2 pr-3">{t("codes.colLastGenerated")}</th>
                  <th className="py-2 pr-3">{t("codes.colLastPrinted")}</th>
                  <th className="py-2 text-right">{t("codes.colActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => {
                  const img = productImageSrc(row.imageFile);
                  return (
                    <tr key={`${row.productId}-${row.entryId ?? ""}`} data-kb-row tabIndex={-1} className={selectedIds.has(row.productId) ? "bg-brand-soft/50" : undefined}>
                      <td className="py-2.5 pr-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[var(--brand,#15803d)]"
                          checked={selectedIds.has(row.productId)}
                          aria-label={t("codes.selectRow", { name: row.name || row.nfsCode || String(row.productId) })}
                          onChange={(e) => { setAllFiltered(false); onToggle(rowToSelected(row), e.target.checked); }}
                        />
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-sm font-semibold text-foreground">{row.nfsCode ?? "—"}</td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2.5">
                          {img ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={img} alt="" loading="lazy" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-xs font-semibold text-foreground-muted" aria-hidden="true">
                              {(row.name || "?").slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <span className="text-foreground/85">{row.name || "—"}</span>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-foreground/60">{row.sku ?? "—"}</td>
                      <td className="py-2.5 pr-3">
                        <BarcodePreview value={row.barcode || row.nfsCode || ""} className="h-8 w-28 object-contain" />
                        <div className="font-mono text-[11px] text-foreground/50">{row.barcode ?? row.nfsCode ?? ""}</div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <QrPreview value={row.nfsCode || row.barcode || ""} className="h-10 w-10" />
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge status={row.status ?? "ACTIVE"} />
                        {row.type && <div className="mt-1 text-[11px] text-foreground-muted">{row.type}</div>}
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-foreground/60">{row.lastGeneratedAt ? fmtDate(row.lastGeneratedAt) : t("codes.never")}</td>
                      <td className="py-2.5 pr-3 text-xs text-foreground/60">{row.lastPrintedAt ? fmtDate(row.lastPrintedAt) : t("codes.never")}</td>
                      <td className="py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <IconBtn open label={`${t("codes.view")} — ${row.nfsCode ?? row.name}`} onClick={() => setDetail(row)}>
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          </IconBtn>
                          <IconBtn label={`${t("codes.preview")} — ${row.nfsCode ?? row.name}`} onClick={() => setPreview(row)}>
                            <ScanEye className="h-4 w-4" aria-hidden="true" />
                          </IconBtn>
                          <IconBtn
                            label={`${t("codes.printOne")} — ${row.nfsCode ?? row.name}`}
                            onClick={() => { onToggle(rowToSelected(row), true); goPrint(); }}
                          >
                            <Printer className="h-4 w-4" aria-hidden="true" />
                          </IconBtn>
                          <a
                            href={`/api/codes/${row.productId}/zpl?language=zpl`}
                            download
                            aria-label={`${t("codes.downloadZpl")} — ${row.nfsCode ?? row.name}`}
                            title={t("codes.downloadZpl")}
                            className="rounded-lg p-2 text-foreground/50 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          >
                            <Download className="h-4 w-4" aria-hidden="true" />
                          </a>
                          <IconBtn label={`${t("codes.regenerate")} — ${row.nfsCode ?? row.name}`} onClick={() => setRegenerating(row)}>
                            <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          </IconBtn>
                          <IconBtn label={`${t("codes.historyAction")} — ${row.nfsCode ?? row.name}`} onClick={() => showHistory(row.productId)}>
                            <History className="h-4 w-4" aria-hidden="true" />
                          </IconBtn>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={list.data?.totalPages ?? 1} total={total} pageSize={pageSize} onPage={setPage} />
        </SectionState>
      </Card>

      {detail && <DetailModal row={detail} onClose={() => setDetail(null)} onChanged={() => list.reload()} />}
      {preview && (
        <Modal title={`${t("codes.preview")} — ${preview.nfsCode ?? preview.name}`} onClose={() => setPreview(null)}>
          <div className="flex flex-col items-center gap-4">
            <div className="rounded-xl bg-surface-muted p-4">
              <LabelArt item={rowToSelected(preview)} mode="both" layout={DEFAULT_LAYOUT} scale={4} />
            </div>
            <div className="flex gap-2">
              <Button onClick={() => { onToggle(rowToSelected(preview), true); setPreview(null); goPrint(); }}>
                <Printer className="h-4 w-4" aria-hidden="true" />
                {t("codes.printOne")}
              </Button>
              <a href={`/api/codes/${preview.productId}/label`} target="_blank" rel="noopener" className={buttonClasses("secondary")}>
                {t("codes.downloadLabel")}
              </a>
            </div>
          </div>
        </Modal>
      )}
      {regenerating && (
        <ConfirmModal
          title={t("codes.regenerateTitle")}
          body={t("codes.regenerateBody", { name: regenerating.name, code: regenerating.nfsCode ?? "—" })}
          confirmLabel={t("codes.regenerateConfirm")}
          busy={regenBusy}
          onConfirm={regenerate}
          onClose={() => setRegenerating(null)}
        />
      )}
    </div>
  );
}

function IconBtn({ label, onClick, children, open }: { label: string; onClick: () => void; children: React.ReactNode; open?: boolean }) {
  return (
    <button
      type="button"
      data-kb-open={open || undefined}
      aria-label={label}
      title={label}
      onClick={onClick}
      className="rounded-lg p-2 text-foreground/50 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    >
      {children}
    </button>
  );
}

function DetailModal({ row, onClose, onChanged }: { row: CodeRow; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const [codeType, setCodeType] = useState<string>("CODE128");
  const [codeValue, setCodeValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState<{ ok: boolean; message: string } | null>(null);

  async function validate() {
    setBusy(true);
    setValidation(null);
    try {
      const res = await api.post<{ valid?: boolean; ok?: boolean; error?: string; reason?: string; message?: string }>(
        "/codes/validate",
        { type: codeType, value: codeValue.trim() }
      );
      const ok = res.valid ?? res.ok ?? true;
      setValidation({ ok, message: ok ? t("codes.codeValid") : t("codes.codeInvalid", { reason: res.reason ?? res.error ?? res.message ?? "" }) });
    } catch (err) {
      setValidation({ ok: false, message: t("codes.codeInvalid", { reason: err instanceof ApiError ? err.message : "" }) });
    } finally {
      setBusy(false);
    }
  }

  async function addCode() {
    setBusy(true);
    try {
      await api.post(`/codes/products/${row.productId}/codes`, {
        type: codeType,
        value: codeValue.trim() || undefined,
      });
      show(t("codes.codeAdded"), "success");
      setCodeValue("");
      onChanged();
      onClose();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusy(false);
    }
  }

  async function entryAction(entryId: number, action: "deactivate" | "archive" | "restore") {
    setBusy(true);
    try {
      await api.post(`/codes/entries/${entryId}/${action}`, {});
      show(t("codes.entryUpdated"), "success");
      onChanged();
      onClose();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusy(false);
    }
  }

  const fields: [string, string][] = [
    [t("codes.fieldProduct"), row.name || "—"],
    [t("codes.colNfs"), row.nfsCode ?? "—"],
    [t("codes.colSku"), row.sku ?? "—"],
    [t("codes.colBarcode"), row.barcode ?? "—"],
    [t("codes.fieldPrice"), row.price != null ? String(row.price) : "—"],
    [t("codes.fieldVariant"), row.variant ?? "—"],
    [t("codes.colStatus"), row.status ?? "—"],
    [t("codes.fieldVersion"), row.version != null ? String(row.version) : "—"],
    [t("codes.fieldPrimary"), row.isPrimary == null ? "—" : row.isPrimary ? t("codes.yes") : t("codes.no")],
    [t("codes.colLastGenerated"), row.lastGeneratedAt ? fmtDate(row.lastGeneratedAt) : t("codes.never")],
    [t("codes.colLastPrinted"), row.lastPrintedAt ? fmtDate(row.lastPrintedAt) : t("codes.never")],
  ];

  return (
    <Modal title={`${t("codes.detailTitle")} — ${row.nfsCode ?? row.name}`} onClose={onClose} size="lg">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-start gap-5">
          <div className="rounded-lg bg-white p-3">
            <BarcodePreview value={row.barcode || row.nfsCode || ""} className="h-16 w-56 object-contain" />
          </div>
          <div className="rounded-lg bg-white p-3">
            <QrPreview value={row.nfsCode || row.barcode || ""} className="h-24 w-24" />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
          {fields.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-foreground-muted">{k}</dt>
              <dd className="font-medium text-foreground">{v}</dd>
            </div>
          ))}
        </dl>

        <div>
          <h3 className="mb-2 text-sm font-semibold text-foreground">{t("codes.productCodes")}</h3>
          {row.codes.length === 0 ? (
            <p className="text-sm text-foreground-muted">{t("codes.noProductCodes")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {row.codes.map((c, i) => (
                <li key={c.id ?? i} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="font-mono text-xs font-semibold">{c.type}</span>
                  <span className="font-mono text-xs">{c.value}</span>
                  <StatusBadge status={c.status} />
                  {c.id != null && (
                    <span className="ml-auto flex gap-1">
                      {c.status !== "DEACTIVATED" && (
                        <Button variant="ghost" className="px-2 py-1 text-xs" disabled={busy} onClick={() => entryAction(c.id as number, "deactivate")}>
                          {t("codes.deactivate")}
                        </Button>
                      )}
                      {c.status !== "ARCHIVED" && (
                        <Button variant="ghost" className="px-2 py-1 text-xs" disabled={busy} onClick={() => entryAction(c.id as number, "archive")}>
                          {t("codes.archive")}
                        </Button>
                      )}
                      {c.status && c.status !== "ACTIVE" && (
                        <Button variant="ghost" className="px-2 py-1 text-xs" disabled={busy} onClick={() => entryAction(c.id as number, "restore")}>
                          {t("codes.restore")}
                        </Button>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-border p-4">
          <h3 className="mb-3 text-sm font-semibold text-foreground">{t("codes.addCode")}</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[160px_1fr]">
            <label className="flex flex-col gap-1">
              <span className={labelCls}>{t("codes.codeType")}</span>
              <select className={inputCls} value={codeType} onChange={(e) => setCodeType(e.target.value)}>
                {CODE_TYPES.map((ct) => (
                  <option key={ct} value={ct}>{ct}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>{t("codes.codeValue")}</span>
              <input className={inputCls} value={codeValue} onChange={(e) => setCodeValue(e.target.value)} />
            </label>
          </div>
          <p className="mt-2 text-xs text-foreground-muted">{t("codes.codeValueHint")}</p>
          {validation && (
            <p className={`mt-2 text-sm ${validation.ok ? "text-success" : "text-danger"}`} role="status">
              {validation.message}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button variant="secondary" onClick={validate} disabled={busy || !codeValue.trim()}>
              {t("codes.validate")}
            </Button>
            <Button onClick={addCode} disabled={busy}>
              {t("codes.addCode")}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
