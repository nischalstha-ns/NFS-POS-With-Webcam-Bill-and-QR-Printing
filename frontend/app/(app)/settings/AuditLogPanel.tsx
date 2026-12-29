"use client";

// SEC-003 admin view of the sensitive-action audit trail. Rendered under
// Settings > Staff for admins only (the API enforces it too).
// i18n keys under audit.* are pending the integrator.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/components/I18nProvider";
import { api } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";

const k = (key: string) => key as TranslationKey;

interface Entry {
  id: number;
  userId: number | null;
  userName: string | null;
  userRole: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  detail: unknown;
  createdAt: string;
}

export function AuditLogPanel() {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(50);
  const q = `?limit=${limit}${filter ? `&action=${encodeURIComponent(filter)}` : ""}`;
  const { data, isLoading, isError } = useQuery({
    queryKey: ["audit", q],
    queryFn: () => api.get<{ total: number; entries: Entry[] }>(`/audit${q}`),
    staleTime: 15_000,
  });

  return (
    <section className="card-surface mt-6 overflow-x-auto p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">{t(k("audit.title"))}</h2>
          <p className="text-xs text-foreground-muted">{t(k("audit.hint"))}</p>
        </div>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value.trim())}
          placeholder={t(k("audit.filterPlaceholder"))}
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          aria-label={t(k("audit.filterPlaceholder"))}
        />
      </div>
      {isLoading && <p className="text-sm text-foreground-muted">{t("team.loading")}</p>}
      {isError && <p role="alert" className="text-sm text-danger">{t("common.loadFailed")}</p>}
      {data && data.entries.length === 0 && <p className="py-6 text-center text-sm text-foreground-muted">{t(k("audit.empty"))}</p>}
      {data && data.entries.length > 0 && (
        <>
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="text-xs text-foreground-muted">
              <tr>
                <th className="py-2 pr-3">{t(k("audit.when"))}</th>
                <th className="py-2 pr-3">{t(k("audit.who"))}</th>
                <th className="py-2 pr-3">{t(k("audit.action"))}</th>
                <th className="py-2">{t(k("audit.detail"))}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td className="tabular whitespace-nowrap py-2 pr-3 text-foreground-muted">{new Date(e.createdAt).toLocaleString()}</td>
                  <td className="py-2 pr-3">{e.userName ?? "—"}{e.userRole ? <span className="text-foreground-muted"> ({e.userRole})</span> : null}</td>
                  <td className="py-2 pr-3 font-medium">{e.action}{e.entity ? <span className="text-foreground-muted"> · {e.entity}{e.entityId ? ` #${e.entityId}` : ""}</span> : null}</td>
                  <td className="max-w-[320px] truncate py-2 text-xs text-foreground-muted" title={e.detail ? JSON.stringify(e.detail) : ""}>
                    {e.detail ? JSON.stringify(e.detail) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.total > data.entries.length && (
            <Button variant="secondary" className="mt-3" onClick={() => setLimit((n) => n + 50)}>
              {t(k("audit.loadMore"))} ({data.entries.length}/{data.total})
            </Button>
          )}
        </>
      )}
    </section>
  );
}
