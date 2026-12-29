"use client";

// Inventory operations (INV-002..005, FEATURE-003): stock movement history,
// low-stock alerts with per-product thresholds, damaged stock, physical
// stock counting, reorder suggestions. Mounted on the Inventory page.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/components/I18nProvider";
import { tx } from "@/lib/advanced";
import { api, describeApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import {
  deltaLabel, discrepancyOf, fetchDamaged, fetchLowStock, fetchMovements,
  fetchReorderSuggestions, parseThreshold, type StockCountSession,
} from "@/lib/inventoryOps";

type Tab = "movements" | "low" | "damaged" | "count" | "reorder";

export function InventoryOpsPanel({ sym, isAdminUser }: { sym: string; isAdminUser: boolean }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("movements");
  const [movementType, setMovementType] = useState("");
  const [countId, setCountId] = useState<number | null>(null);
  const [counted, setCounted] = useState<Record<number, string>>({});

  const movements = useQuery({
    queryKey: ["stock-movements", movementType],
    queryFn: () => fetchMovements({ type: movementType || undefined }),
    enabled: tab === "movements",
  });
  const low = useQuery({ queryKey: ["low-stock-rows"], queryFn: fetchLowStock, enabled: tab === "low" });
  const damaged = useQuery({ queryKey: ["damaged-stock"], queryFn: fetchDamaged, enabled: tab === "damaged" });
  const reorder = useQuery({ queryKey: ["reorder-suggestions"], queryFn: fetchReorderSuggestions, enabled: tab === "reorder" });
  const counts = useQuery({
    queryKey: ["stock-counts"],
    queryFn: () => api.get<{ sessions: { id: number; name: string | null; status: string; createdAt: string }[] }>("/products/stock-counts"),
    enabled: tab === "count",
  });
  const count = useQuery({
    queryKey: ["stock-count", countId],
    queryFn: () => api.get<StockCountSession>(`/products/stock-counts/${countId}`),
    enabled: tab === "count" && countId != null,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["stock-movements"] });
    qc.invalidateQueries({ queryKey: ["low-stock-rows"] });
    qc.invalidateQueries({ queryKey: ["damaged-stock"] });
    qc.invalidateQueries({ queryKey: ["reorder-suggestions"] });
    qc.invalidateQueries({ queryKey: ["stock-counts"] });
    qc.invalidateQueries({ queryKey: ["stock-count"] });
    qc.invalidateQueries({ queryKey: ["products"] });
  };
  const fail = (err: unknown) => show(describeApiError(err, tx(t, "inventoryOps.failed", "Request failed.")), "error");

  const setThreshold = useMutation({
    mutationFn: (row: { productId: number; variantId: number | null }) => {
      const raw = window.prompt(tx(t, "inventoryOps.thresholdPrompt", "Low-stock alert at or below (empty = shop default):"));
      if (raw == null) throw new Error("cancelled");
      const threshold = parseThreshold(raw);
      if (threshold === undefined) throw new Error(tx(t, "inventoryOps.thresholdInvalid", "Enter 0 or more, or leave empty."));
      return api.put(`/products/${row.productId}/low-stock-threshold`, { threshold, variantId: row.variantId ?? undefined });
    },
    onSuccess: () => { show(tx(t, "inventoryOps.thresholdSaved", "Threshold saved."), "success"); invalidate(); },
    onError: (err) => { if ((err as Error).message !== "cancelled") fail(err); },
  });

  const damageAction = useMutation({
    mutationFn: (body: { productId: number; variantId: number | null; action: string }) => {
      const qtyRaw = window.prompt(tx(t, "inventoryOps.damageQty", "Quantity:"));
      if (qtyRaw == null) throw new Error("cancelled");
      const quantity = Number(qtyRaw);
      const reason = body.action === "restore" ? "" : window.prompt(tx(t, "inventoryOps.damageReason", "Reason (broken, expired, torn…):")) ?? "";
      return api.post(`/products/${body.productId}/damage`, { ...body, quantity, reason });
    },
    onSuccess: () => { show(tx(t, "inventoryOps.damageSaved", "Damaged stock updated."), "success"); invalidate(); },
    onError: (err) => { if ((err as Error).message !== "cancelled") fail(err); },
  });

  const startCount = useMutation({
    mutationFn: () => api.post<StockCountSession>("/products/stock-counts", { name: `Count ${new Date().toLocaleDateString()}` }),
    onSuccess: (session) => { setCountId(session.id); setCounted({}); invalidate(); },
    onError: fail,
  });
  const saveCountLines = useMutation({
    mutationFn: () =>
      api.put<StockCountSession>(`/products/stock-counts/${countId}/lines`, {
        lines: Object.entries(counted).map(([lineId, value]) => ({
          lineId: Number(lineId), countedStock: value.trim() === "" ? null : Number(value),
        })),
      }),
    onSuccess: () => { show(tx(t, "inventoryOps.countSaved", "Count saved."), "success"); invalidate(); },
    onError: fail,
  });
  const completeCount = useMutation({
    mutationFn: async () => {
      if (Object.keys(counted).length > 0) await saveCountLines.mutateAsync();
      return api.post<StockCountSession>(`/products/stock-counts/${countId}/complete`, {});
    },
    onSuccess: (session) => {
      show(tx(t, "inventoryOps.countCompleted", "Count completed — {count} line(s) adjusted.", { count: session.adjustedLines ?? 0 }), "success");
      setCounted({}); invalidate();
    },
    onError: fail,
  });

  const tabs: { key: Tab; label: string }[] = [
    { key: "movements", label: tx(t, "inventoryOps.tabMovements", "Stock history") },
    { key: "low", label: tx(t, "inventoryOps.tabLow", "Low stock") },
    { key: "damaged", label: tx(t, "inventoryOps.tabDamaged", "Damaged") },
    { key: "count", label: tx(t, "inventoryOps.tabCount", "Stock count") },
    { key: "reorder", label: tx(t, "inventoryOps.tabReorder", "Reorder") },
  ];

  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label={tx(t, "inventoryOps.title", "Inventory operations")}>
        {tabs.map((item) => (
          <Button key={item.key} variant={tab === item.key ? "primary" : "secondary"} onClick={() => setTab(item.key)}>
            {item.label}
          </Button>
        ))}
      </div>

      {tab === "movements" && (
        <div>
          <label className="mb-3 flex items-center gap-2 text-sm">
            {tx(t, "inventoryOps.movementType", "Type")}
            <select value={movementType} onChange={(e) => setMovementType(e.target.value)} className="rounded-lg border border-border bg-surface px-2 py-1.5">
              <option value="">{tx(t, "inventoryOps.allTypes", "All")}</option>
              {["SALE", "RETURN", "PURCHASE", "MANUAL_ADJUST", "COUNT_ADJUST", "DAMAGE", "DAMAGE_RESTORE", "DAMAGE_WRITEOFF", "CANCEL", "ORDER", "OPENING", "VARIANT_EDIT", "EXTERNAL"].map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </label>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-sm">
              <thead><tr className="text-xs uppercase text-foreground/50">
                <th className="py-2 pr-4">{tx(t, "inventoryOps.colWhen", "When")}</th>
                <th className="py-2 pr-4">{tx(t, "inventoryOps.colProduct", "Product")}</th>
                <th className="py-2 pr-4">{tx(t, "inventoryOps.colType", "Type")}</th>
                <th className="py-2 pr-4">{tx(t, "inventoryOps.colChange", "Previous → New")}</th>
                <th className="py-2 pr-4">{tx(t, "inventoryOps.colReason", "Reason / bill")}</th>
                <th className="py-2">{tx(t, "inventoryOps.colBy", "By")}</th>
              </tr></thead>
              <tbody className="divide-y divide-border">
                {(movements.data?.movements ?? []).map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 pr-4 text-foreground/70">{new Date(m.createdAt).toLocaleString()}</td>
                    <td className="py-2 pr-4">{m.productName}{m.variantLabel ? ` (${m.variantLabel})` : ""}</td>
                    <td className="py-2 pr-4">{m.type}</td>
                    <td className="py-2 pr-4">{m.previousStock} → {m.newStock} ({deltaLabel(m.quantityDelta)})</td>
                    <td className="py-2 pr-4 text-foreground/70">{[m.referenceLabel, m.reason].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="py-2 text-foreground/70">{m.userName ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {movements.isLoading && <p className="py-6 text-center text-sm text-foreground/50">{tx(t, "common.loading", "Loading…")}</p>}
            {!movements.isLoading && (movements.data?.movements.length ?? 0) === 0 && (
              <p className="py-6 text-center text-sm text-foreground/50">{tx(t, "inventoryOps.noMovements", "No stock movements yet.")}</p>
            )}
          </div>
        </div>
      )}

      {tab === "low" && (
        <div className="overflow-x-auto">
          <p className="mb-3 text-sm text-foreground/60">
            {tx(t, "inventoryOps.lowHint", "Shop default alert: {threshold}. A product/variant threshold overrides it.", { threshold: low.data?.threshold ?? 5 })}
          </p>
          <table className="w-full min-w-max text-left text-sm">
            <thead><tr className="text-xs uppercase text-foreground/50">
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colProduct", "Product")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colStock", "Stock")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colThreshold", "Alert at")}</th>
              <th className="py-2" />
            </tr></thead>
            <tbody className="divide-y divide-border">
              {(low.data?.rows ?? []).map((row) => (
                <tr key={`${row.productId}-${row.variantId ?? "p"}`}>
                  <td className="py-2 pr-4">{row.name}{row.variantLabel ? ` (${row.variantLabel})` : ""}</td>
                  <td className="py-2 pr-4 font-semibold text-warning">{row.stock}</td>
                  <td className="py-2 pr-4">{row.threshold}</td>
                  <td className="py-2">
                    <Button variant="secondary" onClick={() => setThreshold.mutate(row)}>
                      {tx(t, "inventoryOps.setThreshold", "Set threshold")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!low.isLoading && (low.data?.rows.length ?? 0) === 0 && (
            <p className="py-6 text-center text-sm text-foreground/50">{tx(t, "inventoryOps.noLow", "Nothing is low on stock.")}</p>
          )}
        </div>
      )}

      {tab === "damaged" && (
        <div className="overflow-x-auto">
          <p className="mb-3 text-sm text-foreground/60">
            {tx(t, "inventoryOps.damagedHint", "Damaged/unsellable units held aside: {units} (value at cost {value}). Mark damaged from the stock-adjust dialog, restore or write off here.", {
              units: damaged.data?.totalUnits ?? 0, value: formatMoney(damaged.data?.totalValueAtCost ?? 0, sym),
            })}
          </p>
          <table className="w-full min-w-max text-left text-sm">
            <thead><tr className="text-xs uppercase text-foreground/50">
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colProduct", "Product")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colDamaged", "Damaged")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colValue", "Value at cost")}</th>
              <th className="py-2" />
            </tr></thead>
            <tbody className="divide-y divide-border">
              {(damaged.data?.rows ?? []).map((row) => (
                <tr key={`${row.productId}-${row.variantId ?? "p"}`}>
                  <td className="py-2 pr-4">{row.name}{row.variantLabel ? ` (${row.variantLabel})` : ""}</td>
                  <td className="py-2 pr-4">{row.damagedStock}</td>
                  <td className="py-2 pr-4">{formatMoney(row.valueAtCost, sym)}</td>
                  <td className="py-2">
                    <span className="flex gap-2">
                      <Button variant="secondary" onClick={() => damageAction.mutate({ productId: row.productId, variantId: row.variantId, action: "restore" })}>
                        {tx(t, "inventoryOps.restore", "Restore")}
                      </Button>
                      {isAdminUser && (
                        <Button variant="danger" onClick={() => damageAction.mutate({ productId: row.productId, variantId: row.variantId, action: "writeoff" })}>
                          {tx(t, "inventoryOps.writeoff", "Write off")}
                        </Button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!damaged.isLoading && (damaged.data?.rows.length ?? 0) === 0 && (
            <p className="py-6 text-center text-sm text-foreground/50">{tx(t, "inventoryOps.noDamaged", "No damaged stock.")}</p>
          )}
        </div>
      )}

      {tab === "count" && (
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button onClick={() => startCount.mutate()} disabled={startCount.isPending}>
              {tx(t, "inventoryOps.startCount", "Start stock count")}
            </Button>
            <select
              aria-label={tx(t, "inventoryOps.openCount", "Open count")}
              value={countId ?? ""}
              onChange={(e) => { setCountId(e.target.value ? Number(e.target.value) : null); setCounted({}); }}
              className="rounded-lg border border-border bg-surface px-2 py-2 text-sm"
            >
              <option value="">{tx(t, "inventoryOps.selectCount", "Select a count…")}</option>
              {(counts.data?.sessions ?? []).map((session) => (
                <option key={session.id} value={session.id}>
                  #{session.id} {session.name ?? ""} — {session.status} ({new Date(session.createdAt).toLocaleDateString()})
                </option>
              ))}
            </select>
            {count.data?.status === "OPEN" && (
              <>
                <Button variant="secondary" onClick={() => saveCountLines.mutate()} disabled={saveCountLines.isPending}>
                  {tx(t, "inventoryOps.saveCount", "Save counted")}
                </Button>
                {isAdminUser && (
                  <Button onClick={() => completeCount.mutate()} disabled={completeCount.isPending}>
                    {tx(t, "inventoryOps.completeCount", "Complete + apply adjustments (admin)")}
                  </Button>
                )}
              </>
            )}
          </div>
          {count.data && (
            <div className="overflow-x-auto">
              <p className="mb-2 text-sm text-foreground/60">
                {tx(t, "inventoryOps.countProgress", "{counted} counted, {diff} with discrepancy. Uncounted lines are left untouched.", {
                  counted: count.data.countedLines, diff: count.data.discrepancyLines,
                })}
              </p>
              <table className="w-full min-w-max text-left text-sm">
                <thead><tr className="text-xs uppercase text-foreground/50">
                  <th className="py-2 pr-4">{tx(t, "inventoryOps.colProduct", "Product")}</th>
                  <th className="py-2 pr-4">{tx(t, "inventoryOps.colExpected", "Expected")}</th>
                  <th className="py-2 pr-4">{tx(t, "inventoryOps.colCounted", "Counted")}</th>
                  <th className="py-2">{tx(t, "inventoryOps.colDiscrepancy", "Discrepancy")}</th>
                </tr></thead>
                <tbody className="divide-y divide-border">
                  {count.data.lines.map((line) => {
                    const raw = counted[line.id] ?? (line.countedStock == null ? "" : String(line.countedStock));
                    const discrepancy = discrepancyOf(line.expectedStock, raw.trim() === "" ? null : Number(raw));
                    return (
                      <tr key={line.id}>
                        <td className="py-2 pr-4">{line.productName}{line.variantLabel ? ` (${line.variantLabel})` : ""}</td>
                        <td className="py-2 pr-4">{line.expectedStock}</td>
                        <td className="py-2 pr-4">
                          <input
                            type="number" min={0} inputMode="decimal" value={raw}
                            disabled={count.data.status !== "OPEN"}
                            aria-label={`${tx(t, "inventoryOps.colCounted", "Counted")} — ${line.productName}`}
                            onChange={(e) => setCounted((prev) => ({ ...prev, [line.id]: e.target.value }))}
                            className="w-24 rounded-lg border border-border bg-surface px-2 py-1.5"
                          />
                        </td>
                        <td className={`py-2 ${discrepancy ? "font-semibold text-warning" : "text-foreground/60"}`}>
                          {discrepancy == null ? "—" : deltaLabel(discrepancy)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "reorder" && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-max text-left text-sm">
            <thead><tr className="text-xs uppercase text-foreground/50">
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colProduct", "Product")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colStock", "Stock")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colSold30", "Sold (30d)")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colCover", "Days of cover")}</th>
              <th className="py-2 pr-4">{tx(t, "inventoryOps.colSuggested", "Suggested qty")}</th>
              <th className="py-2">{tx(t, "inventoryOps.colEstCost", "Est. cost")}</th>
            </tr></thead>
            <tbody className="divide-y divide-border">
              {(reorder.data?.suggestions ?? []).map((row) => (
                <tr key={row.productId}>
                  <td className="py-2 pr-4">{row.name}{row.supplierName ? ` · ${row.supplierName}` : ""}</td>
                  <td className="py-2 pr-4">{row.stock}</td>
                  <td className="py-2 pr-4">{row.soldInWindow}</td>
                  <td className="py-2 pr-4">{row.daysOfCover ?? "—"}</td>
                  <td className="py-2 pr-4 font-semibold">{row.suggestedQty}</td>
                  <td className="py-2">{formatMoney(row.estimatedCost, sym)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!reorder.isLoading && (reorder.data?.suggestions.length ?? 0) === 0 && (
            <p className="py-6 text-center text-sm text-foreground/50">{tx(t, "inventoryOps.noReorder", "No reorder suggestions right now.")}</p>
          )}
        </div>
      )}
    </Card>
  );
}
