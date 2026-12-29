"use client";

// Udharo book (audit 48 §2.4): one page for all customer dues, oldest /
// largest first, one-tap WhatsApp/Viber reminder (opens the app with a
// polite Nepali message ready — never auto-sends).
// Contract (parallel backend): GET /customers/udharo,
// POST /customers/:id/due-payments {amount}.
// Existing in tree: GET /customers (totalDue) and
// POST /customers/:id/settle-due {amount,note} — used as fallbacks.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  asArray,
  matchesSearch,
  normalizeUdharoRow,
  reminderMessage,
  sortUdharo,
  viberReminderLink,
  whatsappReminderLink,
  type UdharoRow,
} from "@/lib/phaseB";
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

async function fetchUdharo(): Promise<UdharoRow[]> {
  try {
    const raw = await api.get<unknown>("/customers/udharo");
    const rows = asArray<Record<string, unknown>>(raw, "customers", "udharo").map((r) => normalizeUdharoRow(r));
    // A single-object reply means the route fell through to /customers/:id
    // style handling on an old backend — treat as "not built" and fall back.
    if (rows.length > 0 || Array.isArray(raw)) return rows.filter((r) => r.due > 0);
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  const raw = await api.get<unknown>("/customers");
  return asArray<Record<string, unknown>>(raw, "customers")
    .map((r) => normalizeUdharoRow(r))
    .filter((r) => r.due > 0);
}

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
  const denaQ = useQuery({
    queryKey: ["phaseB", "dena-baki"],
    queryFn: () => api.get<{ customers: { id: number; name: string; phone: string; imageFile?: string | null; denaBaki: number; linaBaki: number; net: number; whatsappUrl: string; sources: { invoiceNumber: string; refundValue: number; createdAt: string }[] }[]; totalDenaBaki: number; totalLinaBaki: number; net: number }>("/customers/dena-baki"),
  });
  const denaRows = (denaQ.data?.customers ?? []).filter((r) => matchesSearch(search, r.name, r.phone));
  const denaPayMut = useMutation({
    mutationFn: ({ id, amount, note }: { id: number; amount: number; note: string }) =>
      api.post(`/customers/${id}/dena-baki-pay`, { amount, method: "CASH", note: note || undefined }),
    onSuccess: () => {
      show(tt("udharo.denaPaid", { name: denaPayTarget?.name ?? "" }), "success");
      setDenaPayTarget(null);
      qc.invalidateQueries({ queryKey: ["phaseB", "dena-baki"] });
      qc.invalidateQueries({ queryKey: ["phaseB", "udharo"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (err) => show(describeApiError(err, tt("phaseB.paymentFailed")), "error"),
  });

  const listQ = useQuery({ queryKey: ["phaseB", "udharo"], queryFn: fetchUdharo });
  const all = useMemo(() => listQ.data ?? [], [listQ.data]);
  const rows = useMemo(
    () => sortUdharo(all.filter((r) => matchesSearch(search, r.name, r.phone)), sortMode),
    [all, search, sortMode]
  );
  const totalDue = useMemo(() => all.reduce((s, r) => s + r.due, 0), [all]);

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
        <StatCard label={tt("udharo.linaBaki")} value={formatMoney(totalDue, sym)} sub={tt("udharo.customersCount", { count: all.length })} accent />
        <StatCard label={tt("udharo.totalDenaBaki")} value={formatMoney(denaQ.data?.totalDenaBaki ?? 0, sym)} />
        <StatCard label={tt("udharo.netPosition")} value={formatMoney(totalDue - (denaQ.data?.totalDenaBaki ?? 0), sym)} />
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
