"use client";

// Udharo book (audit 48 §2.4): one page for all customer dues, oldest /
// largest first, one-tap WhatsApp/Viber reminder (opens the app with a
// polite Nepali message ready — never auto-sends).
// Contract: GET /customers/udharo?q=&sort=&page=&limit= and
// GET /customers/dena-baki?q=&page=&limit= (audit 66: server search /
// sort / pagination, totals are server aggregates over everyone —
// never a sum of loaded rows, debtor 1001+ reachable via Load more).
// POST /customers/:id/settle-due {amount,note} records a payment.
import { useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { HandCoins, MessageCircle, Phone } from "lucide-react";
import { api, describeApiError } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Badge, StatCard } from "@/components/ui/Bits";
import { useToast } from "@/components/Toast";
import { useShopSettings } from "@/hooks/useShopSettings";
import { CreditPanel } from "@/components/CreditPanel";
import { EntityAvatar, customerPhotoSrc } from "@/components/EntityAvatar";
import { useEasyMode } from "@/hooks/useEasyMode";
import { currencySymbolOf, formatMoney } from "@/lib/format";
import {
  agingBucket,
  normalizeUdharoRow,
  reminderMessage,
  viberReminderLink,
  whatsappReminderLink,
  type UdharoRow,
} from "@/lib/phaseB";
import { flattenPages, pageParams, type Paginated } from "@/lib/pagination";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  ErrorState,
  LoadingState,
  PageShell,
  PaymentModal,
  PhaseBEmpty,
  SearchBox,
  isNotFound,
  usePhaseBT,
} from "@/components/phaseB/shared";

type UdharoPage = Paginated<Record<string, unknown> & { id: number }> & {
  totalDue: number;
  count: number;
};
type DenaRow = { id: number; name: string; phone: string; imageFile?: string | null; denaBaki: number; linaBaki: number; net: number; whatsappUrl: string; sources: { invoiceNumber: string; refundValue: number; createdAt: string }[] };
type DenaPage = Paginated<DenaRow> & { totalDenaBaki: number; totalLinaBaki: number; net: number; count: number };

async function postDuePayment(customerId: number, amount: number, note: string) {
  const body = { amount, note: note || undefined };
  try {
    return await api.post(`/customers/${customerId}/due-payments`, body);
  } catch (err) {
    // Existing endpoint in tree (customers.js settle-due, caps at balance).
    if (isNotFound(err)) return api.post(`/customers/${customerId}/settle-due`, body);
    throw err;
  }
}

export default function UdharoPage() {
  const { tt } = usePhaseBT();
  const { easy } = useEasyMode();
  const { show } = useToast();
  const qc = useQueryClient();
  const { data: shop } = useShopSettings();
  const sym = currencySymbolOf(shop);

  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState<"oldest" | "largest">("oldest");
  const [payTarget, setPayTarget] = useState<UdharoRow | null>(null);
  const [tab, setTab] = useState<"lina" | "dena">("lina");
  const [denaPayTarget, setDenaPayTarget] = useState<{ id: number; name: string; phone: string; imageFile?: string | null; denaBaki: number; whatsappUrl: string; sources: { invoiceNumber: string; refundValue: number; createdAt: string }[] } | null>(null);
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const denaQ = useInfiniteQuery({
    queryKey: ["phaseB", "dena-baki", debouncedSearch],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set("q", debouncedSearch);
      pageParams(params, pageParam, 50);
      return api.get<DenaPage>(`/customers/dena-baki?${params.toString()}`);
    },
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  const denaRows = flattenPages(denaQ.data?.pages);
  const denaTotal = denaQ.data?.pages[denaQ.data.pages.length - 1]?.total ?? 0;
  const totalDenaBaki = denaQ.data?.pages[0]?.totalDenaBaki ?? 0;
  const denaPayMut = useMutation({
    mutationFn: ({ id, amount, note }: { id: number; amount: number; note: string }) =>
      api.post<{ paidAmount: number; requestedAmount: number; capped: boolean }>(`/customers/${id}/dena-baki-pay`, { amount, method: "CASH", note: note || undefined }),
    onSuccess: (result) => {
      // Over-cap payouts cap at the balance — say what was really paid.
      show(
        result?.capped
          ? tt("udharo.denaPaidCapped", {
              name: denaPayTarget?.name ?? "",
              amount: formatMoney(result.paidAmount, sym),
              requested: formatMoney(result.requestedAmount, sym),
            })
          : tt("udharo.denaPaid", { name: denaPayTarget?.name ?? "" }),
        "success"
      );
      setDenaPayTarget(null);
      qc.invalidateQueries({ queryKey: ["phaseB", "dena-baki"] });
      qc.invalidateQueries({ queryKey: ["phaseB", "udharo"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (err) => show(describeApiError(err, tt("phaseB.paymentFailed")), "error"),
  });

  const listQ = useInfiniteQuery({
    queryKey: ["phaseB", "udharo", debouncedSearch, sortMode],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set("q", debouncedSearch);
      params.set("sort", sortMode);
      pageParams(params, pageParam, 50);
      return api.get<UdharoPage>(`/customers/udharo?${params.toString()}`);
    },
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
  const rows = useMemo(
    () => flattenPages(listQ.data?.pages).map((r) => normalizeUdharoRow(r)).filter((r) => r.due > 0),
    [listQ.data]
  );
  const udharoTotal = listQ.data?.pages[listQ.data.pages.length - 1]?.total ?? 0;
  // Server aggregates over EVERY debtor — never a sum of loaded rows.
  const totalDue = listQ.data?.pages[0]?.totalDue ?? 0;
  const debtorCount = listQ.data?.pages[0]?.count ?? 0;

  const payMut = useMutation({
    mutationFn: ({ id, amount, note }: { id: number; amount: number; note: string }) => postDuePayment(id, amount, note),
    onSuccess: () => {
      show(tt("phaseB.paymentRecorded", { name: payTarget?.name ?? "" }), "success");
      setPayTarget(null);
      qc.invalidateQueries({ queryKey: ["phaseB", "udharo"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (err) => show(describeApiError(err, tt("phaseB.paymentFailed")), "error"),
  });

  const bigBtn = easy ? "min-h-[56px] px-6 text-lg" : undefined;
  const bucketTone = { fresh: "good", watch: "warn", old: "bad", unknown: "neutral" } as const;

  return (
    <PageShell title={tt("udharo.title")} subtitle={tt("udharo.subtitle")}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label={tt("udharo.linaBaki")} value={formatMoney(totalDue, sym)} sub={tt("udharo.customersCount", { count: debtorCount })} accent />
        <StatCard label={tt("udharo.totalDenaBaki")} value={formatMoney(totalDenaBaki, sym)} />
        <StatCard label={tt("udharo.netPosition")} value={formatMoney(totalDue - totalDenaBaki, sym)} />
      </div>
      <div className="flex gap-2" role="tablist" aria-label="Lina Baki / Dena Baki">
        {(["lina", "dena"] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={tab === m} onClick={() => setTab(m)}
            className={`rounded-xl border font-semibold focus:outline-none focus:ring-2 focus:ring-brand ${easy ? "min-h-[56px] px-6 text-lg" : "min-h-[44px] px-5 text-sm"} ${tab === m ? "border-brand bg-brand text-brand-foreground" : "border-border bg-surface-muted text-foreground hover:border-brand/50"}`}>
            {m === "lina" ? tt("udharo.linaBaki") : tt("udharo.denaBaki")}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[220px] flex-1">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={tt("udharo.searchPlaceholder")}
            ariaLabel={tt("udharo.searchPlaceholder")}
          />
        </div>
        <div className="flex gap-2" role="radiogroup" aria-label={`${tt("udharo.sortOldest")} / ${tt("udharo.sortLargest")}`}>
          {(["oldest", "largest"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={sortMode === mode}
              onClick={() => setSortMode(mode)}
              className={`rounded-xl border font-semibold focus:outline-none focus:ring-2 focus:ring-brand ${
                easy ? "min-h-[56px] px-5 text-lg" : "min-h-[44px] px-4 text-sm"
              } ${
                sortMode === mode
                  ? "border-brand bg-brand text-brand-foreground"
                  : "border-border bg-surface-muted text-foreground hover:border-brand/50"
              }`}
            >
              {mode === "oldest" ? tt("udharo.sortOldest") : tt("udharo.sortLargest")}
            </button>
          ))}
        </div>
      </div>

      <p className="text-sm text-foreground/60">{tt("udharo.reminderHint")}</p>

      {tab === "dena" ? (
      <Card className="p-5">
        {denaQ.isLoading ? <LoadingState /> : denaQ.isError ? <ErrorState onRetry={() => denaQ.refetch()} /> : denaRows.length === 0 ? (
          <PhaseBEmpty title={tt("udharo.denaEmpty")} />
        ) : (
          <ul className="divide-y divide-border">
            {denaRows.map((r) => (
              <li key={r.id} className={`flex flex-wrap items-center gap-3 ${easy ? "py-4" : "py-3"}`}>
                <EntityAvatar name={r.name} src={customerPhotoSrc(r.imageFile)} size={easy ? 52 : 40} />
                <div className="min-w-0 flex-1">
                  <p className={`font-semibold text-foreground ${easy ? "text-xl" : "text-base"}`}>{r.name}</p>
                  <p className="text-sm text-foreground/60">{r.phone}{r.sources[0] ? ` · ${r.sources[0].invoiceNumber} · ${new Date(r.sources[0].createdAt).toLocaleDateString()}` : ""}</p>
                </div>
                <p className={`font-bold tabular-nums text-success ${easy ? "text-2xl" : "text-lg"}`}>{formatMoney(r.denaBaki, sym)}</p>
                <div className="flex flex-wrap gap-2">
                  <a href={r.whatsappUrl} target="_blank" rel="noopener noreferrer" className={buttonClasses("secondary", bigBtn)}>
                    <MessageCircle className="h-5 w-5" aria-hidden="true" />{tt("udharo.inform")}
                  </a>
                  <Button type="button" onClick={() => setDenaPayTarget(r)} className={bigBtn}>
                    <HandCoins className="h-5 w-5" aria-hidden="true" />{tt("udharo.payCustomer")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {denaRows.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-xs text-foreground/50">
              {tt("pagination.showing", { shown: denaRows.length, total: denaTotal })}
            </p>
            {denaQ.hasNextPage && (
              <Button type="button" variant="secondary" disabled={denaQ.isFetchingNextPage} onClick={() => void denaQ.fetchNextPage()}>
                {tt("pagination.loadMore")}
              </Button>
            )}
          </div>
        )}
      </Card>
      ) : (
      <Card className="p-5">
        {listQ.isLoading ? (
          <LoadingState />
        ) : listQ.isError ? (
          <ErrorState onRetry={() => listQ.refetch()} />
        ) : rows.length === 0 ? (
          <PhaseBEmpty title={tt("udharo.empty")} />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => {
              const bucket = agingBucket(r.agingDays);
              const message = reminderMessage({ name: r.name, amount: r.due, shopName: shop?.shopName, symbol: sym });
              return (
                <li key={r.customerId} className={`flex flex-wrap items-center gap-3 ${easy ? "py-4" : "py-3"}`}>
                  <EntityAvatar name={r.name} src={customerPhotoSrc(r.imageFile)} size={easy ? 52 : 40} />
                  <div className="min-w-0 flex-1">
                    <p className={`font-semibold text-foreground ${easy ? "text-xl" : "text-base"}`}>{r.name}</p>
                    <p className="flex flex-wrap items-center gap-2 text-sm text-foreground/60">
                      {r.phone && (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="h-4 w-4" aria-hidden="true" />
                          {r.phone}
                        </span>
                      )}
                      <Badge tone={bucketTone[bucket]} className={easy ? "px-3 py-1 text-sm" : undefined}>
                        {r.agingDays !== null ? tt("udharo.agingDays", { days: r.agingDays }) : tt("udharo.agingUnknown")}
                      </Badge>
                    </p>
                  </div>
                  <p
                    className={`font-bold tabular-nums text-danger ${easy ? "text-2xl" : "text-lg"}`}
                    aria-label={`${tt("phaseB.due")}: ${formatMoney(r.due, sym)}`}
                  >
                    {formatMoney(r.due, sym)}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={whatsappReminderLink(r.phone, message)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`${tt("udharo.whatsapp")}: ${r.name}`}
                      className={buttonClasses("secondary", bigBtn)}
                    >
                      <MessageCircle className="h-5 w-5" aria-hidden="true" />
                      WhatsApp
                    </a>
                    <a
                      href={viberReminderLink(message)}
                      aria-label={`${tt("udharo.viber")}: ${r.name}`}
                      className={buttonClasses("secondary", bigBtn)}
                    >
                      <MessageCircle className="h-5 w-5" aria-hidden="true" />
                      Viber
                    </a>
                    <Button
                      type="button"
                      aria-label={`${tt("phaseB.recordPayment")}: ${r.name}`}
                      onClick={() => setPayTarget(r)}
                      className={bigBtn}
                    >
                      <HandCoins className="h-5 w-5" aria-hidden="true" />
                      {tt("phaseB.recordPayment")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {rows.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-xs text-foreground/50">
              {tt("pagination.showing", { shown: rows.length, total: udharoTotal })}
            </p>
            {listQ.hasNextPage && (
              <Button type="button" variant="secondary" disabled={listQ.isFetchingNextPage} onClick={() => void listQ.fetchNextPage()}>
                {tt("pagination.loadMore")}
              </Button>
            )}
          </div>
        )}
      </Card>
      )}

      <CreditPanel sym={sym} />

      {payTarget && (
        <PaymentModal
          title={tt("udharo.payTitle", { name: payTarget.name })}
          owesLabel={tt("udharo.owesPre")}
          dueFormatted={formatMoney(payTarget.due, sym)}
          initialAmount={payTarget.due}
          maxAmount={payTarget.due}
          busy={payMut.isPending}
          onClose={() => setPayTarget(null)}
          onSubmit={async (amount, note) => {
            await payMut.mutateAsync({ id: payTarget.customerId, amount, note });
          }}
        />
      )}
      {denaPayTarget && (
        <PaymentModal
          title={tt("udharo.denaPayTitle", { name: denaPayTarget.name })}
          owesLabel={tt("udharo.denaOwesPre")}
          dueFormatted={formatMoney(denaPayTarget.denaBaki, sym)}
          initialAmount={denaPayTarget.denaBaki}
          maxAmount={denaPayTarget.denaBaki}
          busy={denaPayMut.isPending}
          onClose={() => setDenaPayTarget(null)}
          onSubmit={async (amount, note) => { await denaPayMut.mutateAsync({ id: denaPayTarget.id, amount, note }); }}
        />
      )}
    </PageShell>
  );
}
