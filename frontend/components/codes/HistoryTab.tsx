"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Eye, Printer, RefreshCw } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useRovingNavigation } from "@/hooks/useKeyboard";
import { api, describeApiError } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";
import { normalizeHistory, normalizePaged, type HistoryEntry } from "./logic";
import { Pagination, SectionState, StatusBadge, fmtDate, inputCls, labelCls, useAsyncData } from "./shared";

const ACTION_KEYS: Record<string, TranslationKey> = {
  GENERATED: "codes.actGenerated",
  GENERATE: "codes.actGenerated",
  REGENERATED: "codes.actRegenerated",
  REGENERATE: "codes.actRegenerated",
  PRINTED: "codes.actPrinted",
  PRINT: "codes.actPrinted",
  DOWNLOADED: "codes.actDownloaded",
  DOWNLOAD: "codes.actDownloaded",
  CREATED: "codes.actCreated",
  CREATE: "codes.actCreated",
  DEACTIVATED: "codes.actDeactivated",
  DEACTIVATE: "codes.actDeactivated",
  ARCHIVED: "codes.actArchived",
  ARCHIVE: "codes.actArchived",
  RESTORED: "codes.actRestored",
  RESTORE: "codes.actRestored",
  RESERVED: "codes.actReserved",
  RESERVE: "codes.actReserved",
  VALIDATED: "codes.actValidated",
  VALIDATE: "codes.actValidated",
  JOB_CREATED: "codes.actJobCreated",
  PRINT_JOB_CREATED: "codes.actJobCreated",
  JOB_FAILED: "codes.actJobFailed",
  JOB_CANCELLED: "codes.actJobCancelled",
  JOB_CANCELED: "codes.actJobCancelled",
};

const ACTION_OPTIONS = [
  "GENERATED",
  "REGENERATED",
  "PRINTED",
  "DOWNLOADED",
  "CREATED",
  "DEACTIVATED",
  "ARCHIVED",
  "RESTORED",
  "RESERVED",
];

export function HistoryTab({ productFilter }: { productFilter: { productId: number; nonce: number } | null }) {
  const { t } = useTranslation();
  const { ref: tableNavRef, onKeyDown: tableNavKeyDown } = useRovingNavigation({ itemSelector: "[data-kb-row]", orientation: "rows" });
  const { show } = useToast();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [status, setStatus] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [productId, setProductId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [detail, setDetail] = useState<HistoryEntry | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [seenFilterNonce, setSeenFilterNonce] = useState<number | null>(null);
  if (productFilter && productFilter.nonce !== seenFilterNonce) {
    setSeenFilterNonce(productFilter.nonce);
    setProductId(productFilter.productId);
    setPage(1);
  }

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
    if (action) params.set("action", action);
    if (status) params.set("status", status);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    if (productId != null) params.set("productId", String(productId));
    return params;
  }, [search, action, status, dateFrom, dateTo, productId]);

  const history = useAsyncData(async () => {
    const params = new URLSearchParams(query);
    params.set("page", String(page));
    params.set("pageSize", String(pageSize));
    return normalizePaged(await api.get<unknown>(`/codes/history?${params}`), normalizeHistory, page, pageSize);
  }, [query.toString(), page]);

  const rows = history.data?.items ?? [];
  const actionLabel = (a: string) => {
    const key = ACTION_KEYS[a.toUpperCase()];
    return key ? t(key) : a || "—";
  };

  async function reprint(entry: HistoryEntry) {
    if (!entry.printJobId) return;
    setBusyId(entry.id);
    try {
      await api.post(`/codes/jobs/${entry.printJobId}/reprint`, {});
      show(t("codes.jobActionDone"), "success");
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusyId(null);
    }
  }

  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setAction("");
    setStatus("");
    setDateFrom("");
    setDateTo("");
    setProductId(null);
    setPage(1);
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <label className="col-span-2 flex flex-col gap-1">
            <span className={labelCls}>{t("shell.search")}</span>
            <input type="search" className={inputCls} value={searchInput} placeholder={t("codes.searchPlaceholder")} onChange={(e) => setSearchInput(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.filterAction")}</span>
            <select className={inputCls} value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}>
              <option value="">{t("codes.all")}</option>
              {ACTION_OPTIONS.map((a) => (
                <option key={a} value={a}>{actionLabel(a)}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.filterStatus")}</span>
            <select className={inputCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">{t("codes.all")}</option>
              <option value="ACTIVE">{t("codes.statusActive")}</option>
              <option value="DEACTIVATED">{t("codes.statusDeactivated")}</option>
              <option value="ARCHIVED">{t("codes.statusArchived")}</option>
              <option value="COMPLETED">{t("codes.jobCompleted")}</option>
              <option value="FAILED">{t("codes.jobFailedStatus")}</option>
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
          <div className="flex items-end gap-2">
            <Button variant="secondary" onClick={clearFilters}>{t("codes.clearFilters")}</Button>
            <a href={`/api/codes/history/export.csv${query.toString() ? `?${query}` : ""}`} download className={buttonClasses("secondary")}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {t("codes.exportCsv")}
            </a>
            <Button variant="ghost" onClick={history.reload} disabled={history.loading} aria-label={t("codes.refresh")}>
              <RefreshCw className={`h-4 w-4 ${history.loading ? "animate-spin" : ""}`} aria-hidden="true" />
            </Button>
          </div>
        </div>
        {productId != null && (
          <p className="mt-3 text-xs text-foreground-muted">
            {t("codes.fieldProduct")} #{productId} ·{" "}
            <button type="button" className="font-medium text-brand hover:underline" onClick={() => setProductId(null)}>
              {t("codes.clearFilters")}
            </button>
          </p>
        )}
      </Card>

      <Card className="p-5">
        <SectionState
          loading={history.loading && !history.data}
          error={history.error}
          empty={!!history.data && rows.length === 0}
          emptyTitle={t("codes.noHistory")}
          onRetry={history.reload}
        >
          <div className="overflow-x-auto">
            <table ref={tableNavRef} onKeyDown={tableNavKeyDown} className="w-full min-w-[900px] text-left text-sm">
              <thead>
                <tr className="text-xs uppercase text-foreground/50">
                  <th className="py-2 pr-3">{t("codes.colDate")}</th>
                  <th className="py-2 pr-3">{t("codes.colAction")}</th>
                  <th className="py-2 pr-3">{t("codes.colProduct")}</th>
                  <th className="py-2 pr-3">{t("codes.colCode")}</th>
                  <th className="py-2 pr-3">{t("codes.colStatus")}</th>
                  <th className="py-2 pr-3">{t("codes.colPrinter")}</th>
                  <th className="py-2 pr-3">{t("codes.colUser")}</th>
                  <th className="py-2 text-right">{t("codes.colActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((entry) => (
                  <tr key={entry.id} data-kb-row tabIndex={-1}>
                    <td className="py-2.5 pr-3 text-xs text-foreground/60">{fmtDate(entry.createdAt)}</td>
                    <td className="py-2.5 pr-3 font-medium text-foreground">{actionLabel(entry.action)}</td>
                    <td className="py-2.5 pr-3 text-foreground/85">
                      {entry.productName ?? "—"}
                      {entry.nfsCode && <span className="ml-2 font-mono text-xs text-foreground-muted">{entry.nfsCode}</span>}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-foreground/70">
                      {entry.codeType && <span className="mr-1 font-semibold">{entry.codeType}</span>}
                      {entry.codeValue ?? "—"}
                    </td>
                    <td className="py-2.5 pr-3"><StatusBadge status={entry.status} /></td>
                    <td className="py-2.5 pr-3 text-xs text-foreground/70">{entry.printer ?? "—"}</td>
                    <td className="py-2.5 pr-3 text-xs text-foreground/70">{entry.createdBy ?? "—"}</td>
                    <td className="py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          data-kb-open
                          aria-label={`${t("codes.view")} — ${actionLabel(entry.action)}`}
                          title={t("codes.view")}
                          onClick={() => setDetail(entry)}
                          className="rounded-lg p-2 text-foreground/50 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        >
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {entry.printJobId != null && (
                          <button
                            type="button"
                            aria-label={`${t("codes.reprint")} #${entry.printJobId}`}
                            title={t("codes.reprint")}
                            disabled={busyId === entry.id}
                            onClick={() => reprint(entry)}
                            className="rounded-lg p-2 text-foreground/50 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40"
                          >
                            <Printer className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={page} totalPages={history.data?.totalPages ?? 1} total={history.data?.total ?? 0} pageSize={pageSize} onPage={setPage} />
        </SectionState>
      </Card>

      {detail && (
        <Modal title={t("codes.historyDetail")} onClose={() => setDetail(null)}>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {(
              [
                [t("codes.colDate"), fmtDate(detail.createdAt)],
                [t("codes.colAction"), actionLabel(detail.action)],
                [t("codes.colProduct"), detail.productName ?? "—"],
                [t("codes.colNfs"), detail.nfsCode ?? "—"],
                [t("codes.colType"), detail.codeType ?? "—"],
                [t("codes.colCode"), detail.codeValue ?? "—"],
                [t("codes.colPrinter"), detail.printer ?? "—"],
                [t("codes.colUser"), detail.createdBy ?? "—"],
                [t("codes.colJob"), detail.printJobId != null ? `#${detail.printJobId}` : "—"],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k}>
                <dt className="text-xs text-foreground-muted">{k}</dt>
                <dd className="font-medium text-foreground">{v}</dd>
              </div>
            ))}
            <div>
              <dt className="text-xs text-foreground-muted">{t("codes.colStatus")}</dt>
              <dd><StatusBadge status={detail.status} /></dd>
            </div>
          </dl>
          {detail.details && <p className="mt-4 whitespace-pre-wrap break-words text-sm text-foreground/80">{detail.details}</p>}
          {detail.printJobId != null && (
            <Button className="mt-5" disabled={busyId === detail.id} onClick={() => reprint(detail)}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              {t("codes.reprint")}
            </Button>
          )}
        </Modal>
      )}
    </div>
  );
}
