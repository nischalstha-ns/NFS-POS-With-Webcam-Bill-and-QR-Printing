"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useRovingNavigation } from "@/hooks/useKeyboard";
import { api, describeApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { useTranslation } from "@/components/I18nProvider";
import {
  deadStockCsv,
  normalizeDeadStock,
  deadStockTotal,
  tx,
  type DeadStockCsvLabels,
  type DeadStockReport,
} from "@/lib/advanced";

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Dead stock (Phase A): clothes not sold in 60/90 days — money rotting on
// the shelf. Discount suggestion comes from the backend; this section only
// lists, totals, exports and prints it.
export function DeadStockSection({ sym }: { sym: string }) {
  const { t } = useTranslation();
  const [days, setDays] = useState<60 | 90>(60);
  const { ref: toggleNavRef, onKeyDown: toggleNavKeyDown } = useRovingNavigation({
    itemSelector: "button",
    orientation: "horizontal",
    manageTabIndex: false,
  });
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["reports", "dead-stock", days],
    queryFn: async () => normalizeDeadStock(await api.get<unknown>(`/reports/dead-stock?days=${days}`)),
  });
  const items = data?.items ?? [];
  const total = data?.totalValue ?? deadStockTotal(items);
  const money = (n: number) => formatMoney(n, sym);

  const labels: DeadStockCsvLabels = {
    name: tx(t, "reports.deadStock.colProduct", "Product"),
    nfsCode: tx(t, "reports.deadStock.colNfsCode", "NFS code"),
    size: tx(t, "reports.deadStock.colSize", "Size"),
    color: tx(t, "reports.deadStock.colColor", "Color"),
    stock: tx(t, "reports.deadStock.colStock", "Stock"),
    costValue: tx(t, "reports.deadStock.colValueLocked", "Value locked"),
    lastSaleAt: tx(t, "reports.deadStock.colLastSold", "Last sold"),
    daysSinceSale: tx(t, "reports.deadStock.colDays", "Days since sale"),
    suggestedDiscountPct: tx(t, "reports.deadStock.colDiscount", "Suggested discount %"),
    total: tx(t, "reports.deadStock.total", "TOTAL"),
  };

  function downloadCsv() {
    const blob = new Blob(["\uFEFF" + deadStockCsv(items, labels)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dead-stock-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Same hidden-iframe print flow as lib/print.ts (receipts): the OS print
  // dialog opens without leaving the reports page.
  function printList() {
    const title = tx(t, "reports.deadStock.title", "Dead stock — not sold for {days} days", { days });
    const rows = items
      .map(
        (i) =>
          `<tr><td>${escapeHtml(i.name)}</td><td>${escapeHtml(i.nfsCode ?? "—")}</td>` +
          `<td>${escapeHtml(i.size ?? "—")}</td><td>${escapeHtml(i.color ?? "—")}</td>` +
          `<td class="r">${i.stock}</td><td class="r">${escapeHtml(money(i.costValue))}</td>` +
          `<td class="r">${i.daysSinceSale ?? "—"}</td><td class="r">${i.suggestedDiscountPct}%</td></tr>`
      )
      .join("");
    const html =
      `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
      `<style>body{font-family:sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse}` +
      `th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;font-size:13px}.r{text-align:right}` +
      `tfoot td{font-weight:bold}</style></head><body><h1>${escapeHtml(title)}</h1>` +
      `<table><thead><tr><th>${escapeHtml(labels.name)}</th><th>${escapeHtml(labels.nfsCode)}</th>` +
      `<th>${escapeHtml(labels.size)}</th><th>${escapeHtml(labels.color)}</th><th class="r">${escapeHtml(labels.stock)}</th>` +
      `<th class="r">${escapeHtml(labels.costValue)}</th><th class="r">${escapeHtml(labels.daysSinceSale)}</th>` +
      `<th class="r">${escapeHtml(labels.suggestedDiscountPct)}</th></tr></thead><tbody>${rows}</tbody>` +
      `<tfoot><tr><td colspan="5">${escapeHtml(labels.total)}</td><td class="r">${escapeHtml(money(total))}</td><td></td><td></td></tr></tfoot></table>` +
      `</body></html>`;
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.position = "fixed";
    frame.style.top = "-10000px";
    frame.style.left = "-10000px";
    frame.style.width = "900px";
    frame.style.height = "700px";
    frame.style.border = "none";
    document.body.appendChild(frame);
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } finally {
        setTimeout(() => frame.remove(), 1000);
      }
    };
    frame.srcdoc = html;
  }

  return (
    <section className="rise card-surface mb-4 p-5" style={{ "--i": 10 } as React.CSSProperties}>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">
          {tx(t, "reports.deadStock.title", "Dead stock — not sold for {days} days", { days })}
        </h2>
        <div
          ref={toggleNavRef}
          onKeyDown={toggleNavKeyDown}
          role="group"
          aria-label={tx(t, "reports.deadStock.rangeLabel", "Not sold for how many days")}
          className="flex rounded-xl border border-border bg-surface p-1"
        >
          {([60, 90] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className={`min-h-11 rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${days === d ? "bg-brand text-brand-foreground" : "text-foreground-muted hover:text-foreground"}`}
            >
              {tx(t, "reports.deadStock.daysOption", "{days} days", { days: d })}
            </button>
          ))}
        </div>
      </div>
      <p className="mb-3 text-sm text-foreground-muted">
        {tx(
          t,
          "reports.deadStock.desc",
          "Items sitting unsold. Give the suggested discount, move them to the front, or clear them in a sale."
        )}
      </p>

      {isLoading ? (
        <p className="py-8 text-center text-sm text-foreground-muted">
          {tx(t, "reports.deadStock.loading", "Loading dead stock…")}
        </p>
      ) : isError ? (
        <div className="py-6 text-center">
          <p role="alert" className="text-sm text-danger">
            {describeApiError(error, tx(t, "reports.deadStock.loadFailed", "Could not load dead stock."))}
          </p>
          <Button variant="secondary" className="mt-3" onClick={() => refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="py-8 text-center text-sm text-foreground-muted">
          {tx(t, "reports.deadStock.empty", "Nothing dead — everything sold within {days} days.", { days })}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs text-foreground-muted">
                <tr>
                  <th scope="col" className="py-2 pr-3">{labels.name}</th>
                  <th scope="col" className="py-2 pr-3">{labels.nfsCode}</th>
                  <th scope="col" className="py-2 pr-3">{labels.size}</th>
                  <th scope="col" className="py-2 pr-3">{labels.color}</th>
                  <th scope="col" className="py-2 pr-3 text-right">{labels.stock}</th>
                  <th scope="col" className="py-2 pr-3 text-right">{labels.costValue}</th>
                  <th scope="col" className="py-2 pr-3 text-right">{labels.daysSinceSale}</th>
                  <th scope="col" className="py-2 text-right">{labels.suggestedDiscountPct}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((i) => (
                  <tr key={`${i.productId}-${i.size ?? ""}-${i.color ?? ""}`}>
                    <td className="py-2.5 pr-3 font-medium">{i.name}</td>
                    <td className="py-2.5 pr-3 text-foreground-muted">{i.nfsCode ?? "—"}</td>
                    <td className="py-2.5 pr-3">{i.size ?? "—"}</td>
                    <td className="py-2.5 pr-3">{i.color ?? "—"}</td>
                    <td className="tabular py-2.5 pr-3 text-right">{i.stock}</td>
                    <td className="tabular py-2.5 pr-3 text-right font-medium">{money(i.costValue)}</td>
                    <td className="tabular py-2.5 pr-3 text-right">
                      {i.daysSinceSale ?? tx(t, "reports.deadStock.neverSold", "Never sold")}
                    </td>
                    <td className="tabular py-2.5 text-right">{i.suggestedDiscountPct}%</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border font-semibold">
                  <td className="py-2.5 pr-3" colSpan={5}>
                    {tx(t, "reports.deadStock.totalLocked", "Total value locked")}
                  </td>
                  <td className="tabular py-2.5 pr-3 text-right">{money(total)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" variant="secondary" className="min-h-11" onClick={downloadCsv}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {tx(t, "reports.deadStock.exportCsv", "Download CSV")}
            </Button>
            <Button type="button" variant="secondary" className="min-h-11" onClick={printList}>
              <Printer className="h-4 w-4" aria-hidden="true" />
              {tx(t, "reports.deadStock.print", "Print list")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
