"use client";

// REPORT additions: sales by cashier, payment reconciliation (billed vs
// collected per tender, gap explained), and inventory valuation.
// i18n keys under reports.extra.* are pending the integrator (locale files
// are owned elsewhere this round) — cast until they land.
import { Download } from "lucide-react";
import { Badge } from "@/components/ui/Bits";
import { buttonClasses } from "@/components/ui/Button";
import { useTranslation } from "@/components/I18nProvider";
import { useByCashier, useInventoryValuation, usePaymentReconciliation } from "@/hooks/useReports";
import { formatMoney } from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n";

const k = (key: string) => key as TranslationKey;

export function ExtraReportsSection({ days, sym }: { days: number; sym: string }) {
  const { t } = useTranslation();
  const money = (n: number) => formatMoney(n, sym);
  const cashier = useByCashier(days);
  const recon = usePaymentReconciliation(days);
  const valuation = useInventoryValuation();
  const r = recon.data;
  const v = valuation.data;

  return (
    <>
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="card-surface overflow-x-auto p-5">
          <h2 className="mb-3 text-base font-semibold">{t(k("reports.extra.byCashier"))}</h2>
          {(cashier.data?.cashiers.length ?? 0) === 0 ? (
            <p className="py-6 text-center text-sm text-foreground-muted">{t("reports.noSales")}</p>
          ) : (
            <table className="w-full min-w-[420px] text-left text-sm">
              <thead className="text-xs text-foreground-muted">
                <tr>
                  <th className="py-2 pr-3">{t(k("reports.extra.cashier"))}</th>
                  <th className="py-2 pr-3 text-right">{t("reports.bills")}</th>
                  <th className="py-2 pr-3 text-right">{t("reports.revenue")}</th>
                  <th className="py-2 pr-3 text-right">{t(k("reports.extra.discounts"))}</th>
                  <th className="py-2 text-right">{t("reports.averageBill")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cashier.data!.cashiers.map((c) => (
                  <tr key={c.cashier}>
                    <td className="py-2 pr-3 font-medium">{c.cashier}</td>
                    <td className="tabular py-2 pr-3 text-right">{c.bills}</td>
                    <td className="tabular py-2 pr-3 text-right">{money(c.revenue)}</td>
                    <td className="tabular py-2 pr-3 text-right">{money(c.discounts)}</td>
                    <td className="tabular py-2 text-right">{money(c.avgBill)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card-surface overflow-x-auto p-5">
          <h2 className="mb-1 text-base font-semibold">{t(k("reports.extra.paymentReconciliation"))}</h2>
          <p className="mb-3 text-xs text-foreground-muted">{t(k("reports.extra.paymentReconciliationHint"))}</p>
          {r && (
            <>
              <table className="w-full min-w-[380px] text-left text-sm">
                <thead className="text-xs text-foreground-muted">
                  <tr>
                    <th className="py-2 pr-3">{t(k("reports.extra.method"))}</th>
                    <th className="py-2 pr-3 text-right">{t(k("reports.extra.collected"))}</th>
                    <th className="py-2 pr-3 text-right">{t(k("reports.extra.refunds"))}</th>
                    <th className="py-2 text-right">{t(k("reports.extra.net"))}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {r.byMethod.map((m) => (
                    <tr key={m.method}>
                      <td className="py-2 pr-3 font-medium">{m.method}</td>
                      <td className="tabular py-2 pr-3 text-right">{money(m.collected)}</td>
                      <td className="tabular py-2 pr-3 text-right">{money(m.refunds)}</td>
                      <td className="tabular py-2 text-right">{money(m.net)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="py-2 pr-3">{t(k("reports.extra.total"))}</td>
                    <td className="tabular py-2 pr-3 text-right">{money(r.totalCollected)}</td>
                    <td className="tabular py-2 pr-3 text-right">{money(r.totalRefunds)}</td>
                    <td className="tabular py-2 text-right">{money(r.netCollected)}</td>
                  </tr>
                </tbody>
              </table>
              <dl className="mt-3 space-y-1 text-xs text-foreground-muted">
                <div className="flex justify-between"><dt>{t(k("reports.extra.billed"))}</dt><dd className="tabular">{money(r.billed)}</dd></div>
                <div className="flex justify-between"><dt>{t(k("reports.extra.newDue"))}</dt><dd className="tabular">{money(r.explainedGap.newDue)}</dd></div>
                <div className="flex justify-between"><dt>{t(k("reports.extra.creditApplied"))}</dt><dd className="tabular">{money(r.explainedGap.creditApplied)}</dd></div>
                <div className="flex justify-between"><dt>{t(k("reports.extra.dueCollected"))}</dt><dd className="tabular">{money(r.dueCollected)}</dd></div>
              </dl>
            </>
          )}
        </section>
      </div>

      <section className="card-surface mb-4 overflow-x-auto p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t(k("reports.extra.inventoryValuation"))}</h2>
          <a href="/api/reports/inventory-export.csv" download className={buttonClasses("secondary")}>
            <Download className="h-4 w-4" aria-hidden="true" /> {t(k("reports.extra.exportInventoryCsv"))}
          </a>
        </div>
        {v && (
          <>
            <div className="mb-3 flex flex-wrap gap-2 text-sm">
              <Badge tone="brand">{t(k("reports.extra.costValue"))}: {money(v.costValue)}</Badge>
              <Badge>{t(k("reports.extra.retailValue"))}: {money(v.retailValue)}</Badge>
              <Badge tone="good">{t(k("reports.extra.potentialProfit"))}: {money(v.potentialProfit)} ({v.marginPct}%)</Badge>
              <Badge tone={v.lowStockCount > 0 ? "warn" : "neutral"}>{t(k("reports.extra.lowStock"))}: {v.lowStockCount}</Badge>
              {v.damagedUnits > 0 && <Badge tone="bad">{t(k("reports.extra.damaged"))}: {v.damagedUnits} · {money(v.damagedCostValue)}</Badge>}
            </div>
            <table className="w-full min-w-[420px] text-left text-sm">
              <thead className="text-xs text-foreground-muted">
                <tr>
                  <th className="py-2 pr-3">{t(k("reports.extra.category"))}</th>
                  <th className="py-2 pr-3 text-right">{t(k("reports.extra.units"))}</th>
                  <th className="py-2 pr-3 text-right">{t(k("reports.extra.costValue"))}</th>
                  <th className="py-2 text-right">{t(k("reports.extra.retailValue"))}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {v.byCategory.map((c) => (
                  <tr key={c.category}>
                    <td className="py-2 pr-3 font-medium">{c.category}</td>
                    <td className="tabular py-2 pr-3 text-right">{c.units}</td>
                    <td className="tabular py-2 pr-3 text-right">{money(c.costValue)}</td>
                    <td className="tabular py-2 text-right">{money(c.retailValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    </>
  );
}
