"use client";

// Supplier payable book (audit 48 §2.3). Purchasing already has supplier
// CRUD (/purchasing/suppliers); this page is only "kati tirna baki".
// Contract (parallel backend): GET /suppliers/payable,
// POST/GET /suppliers/:id/payments. Fallbacks if not built yet:
// /purchasing/suppliers/payable, then plain /purchasing/suppliers list
// (due fields read defensively; may show 0 until payable lands).
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, HandCoins } from "lucide-react";
import { api, describeApiError } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { StatCard } from "@/components/ui/Bits";
import { useToast } from "@/components/Toast";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useEasyMode } from "@/hooks/useEasyMode";
import { EntityAvatar, supplierPhotoSrc } from "@/components/EntityAvatar";
import { currencySymbolOf, formatMoney } from "@/lib/format";
import {
  asArray,
  matchesSearch,
  normalizeSupplierPayable,
  num,
  sortPayable,
  type SupplierPayable,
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

interface SupplierPayment {
  id: number;
  amount: number;
  note: string | null;
  createdAt: string | null;
}

async function fetchPayable(): Promise<SupplierPayable[]> {
  for (const path of ["/purchasing/suppliers/payables", "/suppliers/payable", "/purchasing/suppliers/payable", "/purchasing/suppliers"]) {
    try {
      const raw = await api.get<unknown>(path);
      return sortPayable(
        asArray<Record<string, unknown>>(raw, "suppliers", "payable").map(normalizeSupplierPayable)
      );
    } catch (err) {
      if (isNotFound(err)) continue;
      throw err;
    }
  }
  return [];
}

async function fetchPayments(supplierId: number): Promise<SupplierPayment[]> {
  for (const path of [`/suppliers/${supplierId}/payments`, `/purchasing/suppliers/${supplierId}/payments`]) {
    try {
      const raw = await api.get<unknown>(path);
      return asArray<Record<string, unknown>>(raw, "payments").map((r) => ({
        id: num(r.id),
        amount: num(r.amount),
        note: r.note != null ? String(r.note) : null,
        createdAt: r.createdAt != null ? String(r.createdAt) : r.date != null ? String(r.date) : null,
      }));
    } catch (err) {
      if (isNotFound(err)) continue;
      throw err;
    }
  }
  return [];
}

async function postPayment(supplierId: number, amount: number, note: string) {
  const body = { amount, note: note || undefined };
  try {
    return await api.post(`/suppliers/${supplierId}/payments`, body);
  } catch (err) {
    if (isNotFound(err)) return api.post(`/purchasing/suppliers/${supplierId}/payments`, body);
    throw err;
  }
}

export default function SuppliersPayablePage() {
  const { tt } = usePhaseBT();
  const { easy } = useEasyMode();
  const { show } = useToast();
  const qc = useQueryClient();
  const { data: shop } = useShopSettings();
  const sym = currencySymbolOf(shop);

  const [search, setSearch] = useState("");
  const [payTarget, setPayTarget] = useState<SupplierPayable | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const listQ = useQuery({ queryKey: ["phaseB", "suppliers-payable"], queryFn: fetchPayable });
  const historyQ = useQuery({
    queryKey: ["phaseB", "supplier-payments", expandedId],
    queryFn: () => fetchPayments(expandedId as number),
    enabled: expandedId !== null,
  });

  const rows = useMemo(
    () => (listQ.data ?? []).filter((r) => matchesSearch(search, r.name, r.phone)),
    [listQ.data, search]
  );
  const totalDue = useMemo(() => (listQ.data ?? []).reduce((s, r) => s + r.due, 0), [listQ.data]);

  const payMut = useMutation({
    mutationFn: ({ id, amount, note }: { id: number; amount: number; note: string }) => postPayment(id, amount, note),
    onSuccess: (_data, vars) => {
      show(tt("phaseB.paymentRecorded", { name: payTarget?.name ?? "" }), "success");
      setPayTarget(null);
      qc.invalidateQueries({ queryKey: ["phaseB", "suppliers-payable"] });
      qc.invalidateQueries({ queryKey: ["phaseB", "supplier-payments", vars.id] });
    },
    onError: (err) => show(describeApiError(err, tt("phaseB.paymentFailed")), "error"),
  });

  const bigBtn = easy ? "min-h-[56px] px-6 text-lg" : undefined;

  return (
    <PageShell title={tt("suppliers.title")} subtitle={tt("suppliers.subtitle")}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label={tt("suppliers.totalDue")} value={formatMoney(totalDue, sym)} accent />
      </div>

      <SearchBox
        value={search}
        onChange={setSearch}
        placeholder={tt("suppliers.searchPlaceholder")}
        ariaLabel={tt("suppliers.searchPlaceholder")}
      />

      <Card className="p-5">
        {listQ.isLoading ? (
          <LoadingState />
        ) : listQ.isError ? (
          <ErrorState onRetry={() => listQ.refetch()} />
        ) : rows.length === 0 ? (
          <PhaseBEmpty title={tt("suppliers.empty")} />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => {
              const expanded = expandedId === r.supplierId;
              return (
                <li key={r.supplierId} className={easy ? "py-4" : "py-3"}>
                  <div className="flex flex-wrap items-center gap-3">
                    <EntityAvatar name={r.name} src={supplierPhotoSrc(r.imageFile)} size={easy ? 52 : 40} />
                    <div className="min-w-0 flex-1">
                      <p className={`font-semibold text-foreground ${easy ? "text-xl" : "text-base"}`}>{r.name}</p>
                      <p className="text-sm text-foreground/60">
                        {r.phone ?? ""}
                        {r.totalPurchased > 0 &&
                          ` · ${tt("suppliers.purchased")}: ${formatMoney(r.totalPurchased, sym)} · ${tt("suppliers.paid")}: ${formatMoney(r.totalPaid, sym)}`}
                      </p>
                    </div>
                    <p
                      className={`font-bold tabular-nums ${r.due > 0 ? "text-danger" : "text-success"} ${easy ? "text-2xl" : "text-lg"}`}
                      aria-label={`${tt("phaseB.due")}: ${formatMoney(r.due, sym)}`}
                    >
                      {formatMoney(r.due, sym)}
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      aria-expanded={expanded}
                      aria-label={`${tt("suppliers.paymentHistory")}: ${r.name}`}
                      onClick={() => setExpandedId(expanded ? null : r.supplierId)}
                      className={bigBtn}
                    >
                      {expanded ? (
                        <ChevronDown className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-5 w-5" aria-hidden="true" />
                      )}
                      {tt("suppliers.paymentHistory")}
                    </Button>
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
                  {expanded && (
                    <div className="mt-3 rounded-xl bg-surface-muted p-4">
                      {historyQ.isLoading ? (
                        <LoadingState />
                      ) : historyQ.isError ? (
                        <ErrorState onRetry={() => historyQ.refetch()} />
                      ) : !historyQ.data || historyQ.data.length === 0 ? (
                        <p className="text-sm text-foreground/50">{tt("suppliers.historyEmpty")}</p>
                      ) : (
                        <ul className="flex flex-col gap-2">
                          {historyQ.data.map((p) => (
                            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                              <span className="text-foreground/70">
                                {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : "—"}
                                {p.note ? ` — ${p.note}` : ""}
                              </span>
                              <span className="font-semibold tabular-nums text-foreground">{formatMoney(p.amount, sym)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {payTarget && (
        <PaymentModal
          title={tt("suppliers.payTitle", { name: payTarget.name })}
          owesLabel={tt("suppliers.owesPre")}
          dueFormatted={formatMoney(payTarget.due, sym)}
          initialAmount={payTarget.due}
          busy={payMut.isPending}
          onClose={() => setPayTarget(null)}
          onSubmit={async (amount, note) => {
            await payMut.mutateAsync({ id: payTarget.supplierId, amount, note });
          }}
        />
      )}
    </PageShell>
  );
}
