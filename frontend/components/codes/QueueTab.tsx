"use client";

import { useEffect, useState } from "react";
import { Download, Pause, Play, RefreshCw, RotateCcw, XCircle } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useRovingNavigation } from "@/hooks/useKeyboard";
import { api, describeApiError } from "@/lib/api";
import { isActiveJob, normalizeJob, normalizePaged, type PrintJob } from "./logic";
import { ConfirmModal, Pagination, SectionState, StatusBadge, downloadFromApi, fmtDate, useAsyncData } from "./shared";

export function QueueTab() {
  const { ref: tableNavRef, onKeyDown: tableNavKeyDown } = useRovingNavigation({ itemSelector: "[data-kb-row]", orientation: "rows" });
  const { t } = useTranslation();
  const { show } = useToast();
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [busyId, setBusyId] = useState<number | null>(null);
  const [cancelling, setCancelling] = useState<PrintJob | null>(null);
  const [errorJob, setErrorJob] = useState<PrintJob | null>(null);

  const jobs = useAsyncData(async () => {
    return normalizePaged(
      await api.get<unknown>(`/codes/jobs?page=${page}&pageSize=${pageSize}`),
      (r) => normalizeJob(r),
      page,
      pageSize
    );
  }, [page]);

  const rows = jobs.data?.items ?? [];
  const hasActive = rows.some((j) => isActiveJob(j.status));

  // Auto-refresh while anything is still moving.
  useEffect(() => {
    if (!hasActive) return;
    const id = setInterval(() => jobs.reload(), 3000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActive]);

  async function act(job: PrintJob, action: "cancel" | "pause" | "resume" | "retry" | "reprint") {
    setBusyId(job.id);
    try {
      await api.post(`/codes/jobs/${job.id}/${action}`, {});
      show(t("codes.jobActionDone"), "success");
      jobs.reload();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusyId(null);
      setCancelling(null);
    }
  }

  async function downloadPdf(job: PrintJob) {
    setBusyId(job.id);
    try {
      await downloadFromApi(`/codes/jobs/${job.id}/pdf`, `nfs-labels-${job.id}.pdf`);
      show(t("codes.pdfDownloaded"), "success");
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={jobs.reload} disabled={jobs.loading}>
          <RefreshCw className={`h-4 w-4 ${jobs.loading ? "animate-spin" : ""}`} aria-hidden="true" />
          {t("codes.refresh")}
        </Button>
        {hasActive && <span className="text-xs text-foreground-muted">{t("codes.queueAutoRefresh")}</span>}
      </div>
      <SectionState
        loading={jobs.loading && !jobs.data}
        error={jobs.error}
        empty={!!jobs.data && rows.length === 0}
        emptyTitle={t("codes.noJobs")}
        onRetry={jobs.reload}
      >
        <div className="overflow-x-auto">
          <table ref={tableNavRef} onKeyDown={tableNavKeyDown} className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="text-xs uppercase text-foreground/50">
                <th className="py-2 pr-3">{t("codes.colJob")}</th>
                <th className="py-2 pr-3">{t("codes.colStatus")}</th>
                <th className="py-2 pr-3">{t("codes.colProgress")}</th>
                <th className="py-2 pr-3">{t("codes.colOutput")}</th>
                <th className="py-2 pr-3">{t("codes.colPrinter")}</th>
                <th className="py-2 pr-3">{t("codes.colCopies")}</th>
                <th className="py-2 pr-3">{t("codes.colCreated")}</th>
                <th className="py-2 pr-3">{t("codes.colCompleted")}</th>
                <th className="py-2 text-right">{t("codes.colActions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((job) => {
                const active = isActiveJob(job.status);
                const busy = busyId === job.id;
                return (
                  <tr key={job.id} data-kb-row tabIndex={-1}>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-foreground">#{job.id}</td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge status={job.status} />
                      {job.error && (
                        <button
                          type="button"
                          data-kb-open
                          className="mt-1 block text-left text-xs text-danger underline-offset-2 hover:underline"
                          onClick={() => setErrorJob(job)}
                        >
                          {t("codes.errorDetails")}
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      {job.progress != null ? (
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-20 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={Math.round(job.progress)} aria-valuemin={0} aria-valuemax={100}>
                            <div className="h-full bg-brand" style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }} />
                          </div>
                          <span className="text-xs text-foreground-muted">{Math.round(job.progress)}%</span>
                        </div>
                      ) : (
                        <span className="text-foreground-muted">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-foreground/70">
                      {job.output ?? "—"}
                      {job.mode && <span className="text-foreground-muted"> · {job.mode}</span>}
                    </td>
                    <td className="py-2.5 pr-3 text-xs text-foreground/70">{job.printerName ?? job.printerKey ?? "—"}</td>
                    <td className="py-2.5 pr-3 text-foreground/80">{job.totalLabels ?? job.copies ?? "—"}</td>
                    <td className="py-2.5 pr-3 text-xs text-foreground/60">{fmtDate(job.createdAt)}</td>
                    <td className="py-2.5 pr-3 text-xs text-foreground/60">{job.completedAt ? fmtDate(job.completedAt) : "—"}</td>
                    <td className="py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {active && job.status !== "PAUSED" && (
                          <QBtn label={`${t("codes.pause")} #${job.id}`} disabled={busy} onClick={() => act(job, "pause")}>
                            <Pause className="h-4 w-4" aria-hidden="true" />
                          </QBtn>
                        )}
                        {job.status === "PAUSED" && (
                          <QBtn label={`${t("codes.resume")} #${job.id}`} disabled={busy} onClick={() => act(job, "resume")}>
                            <Play className="h-4 w-4" aria-hidden="true" />
                          </QBtn>
                        )}
                        {active && (
                          <QBtn label={`${t("codes.cancelJob")} #${job.id}`} disabled={busy} onClick={() => setCancelling(job)}>
                            <XCircle className="h-4 w-4" aria-hidden="true" />
                          </QBtn>
                        )}
                        {(job.status === "FAILED" || job.status === "CANCELLED" || job.status === "CANCELED") && (
                          <QBtn label={`${t("codes.retryJob")} #${job.id}`} disabled={busy} onClick={() => act(job, "retry")}>
                            <RotateCcw className="h-4 w-4" aria-hidden="true" />
                          </QBtn>
                        )}
                        {!active && (
                          <QBtn label={`${t("codes.reprint")} #${job.id}`} disabled={busy} onClick={() => act(job, "reprint")}>
                            <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          </QBtn>
                        )}
                        <QBtn label={`${t("codes.downloadPdf")} #${job.id}`} disabled={busy} onClick={() => downloadPdf(job)}>
                          <Download className="h-4 w-4" aria-hidden="true" />
                        </QBtn>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pagination page={page} totalPages={jobs.data?.totalPages ?? 1} total={jobs.data?.total ?? 0} pageSize={pageSize} onPage={setPage} />
      </SectionState>

      {cancelling && (
        <ConfirmModal
          title={t("codes.confirmCancelJobTitle")}
          body={t("codes.confirmCancelJob", { id: cancelling.id })}
          confirmLabel={t("codes.cancelJob")}
          busy={busyId === cancelling.id}
          onConfirm={() => act(cancelling, "cancel")}
          onClose={() => setCancelling(null)}
        />
      )}
      {errorJob && (
        <Modal title={`${t("codes.errorDetails")} — #${errorJob.id}`} onClose={() => setErrorJob(null)}>
          <p className="whitespace-pre-wrap break-words text-sm text-danger">{errorJob.error}</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-foreground-muted">{t("codes.colStatus")}</dt>
              <dd><StatusBadge status={errorJob.status} /></dd>
            </div>
            <div>
              <dt className="text-xs text-foreground-muted">{t("codes.colPrinter")}</dt>
              <dd>{errorJob.printerName ?? errorJob.printerKey ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-foreground-muted">{t("codes.colCreated")}</dt>
              <dd>{fmtDate(errorJob.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-xs text-foreground-muted">{t("codes.colCompleted")}</dt>
              <dd>{fmtDate(errorJob.completedAt)}</dd>
            </div>
          </dl>
        </Modal>
      )}
    </Card>
  );
}

function QBtn({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded-lg p-2 text-foreground/50 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40"
    >
      {children}
    </button>
  );
}
