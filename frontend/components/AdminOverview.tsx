"use client";

// Admin overview (one /reports/admin-dashboard call): daily/weekly/monthly
// revenue + net profit, inventory value, best sellers (30 days) and staff
// transactions (30 days). Rendered only for users with the reports right;
// the backend enforces the same permission.
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useTranslation } from "@/components/I18nProvider";
import type { TranslationKey } from "@/lib/i18n";

interface Period { current: { revenue: number; netProfit: number; bills: number }; deltas: { revenue: number } }
interface AdminDashboard {
  periods: { daily: Period; weekly: Period; monthly: Period };
  inventory: { units: number; costValue: number; retailValue: number; lowStockCount: number };
  bestSellers: { id: number; name: string; qty: number; net: number; profit: number }[];
  staffTransactions: { cashier: string; bills: number; revenue: number; avgBill: number }[];
}

export function AdminOverview({ money }: { money: (n: number) => string }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ["admin-dashboard"],
    queryFn: () => api.get<AdminDashboard>("/reports/admin-dashboard"),
    staleTime: 60_000,
  });
  if (!data) return null;
  const periods: [TranslationKey, Period][] = [
    ["dashboard.periodDaily", data.periods.daily],
    ["dashboard.periodWeekly", data.periods.weekly],
    ["dashboard.periodMonthly", data.periods.monthly],
  ];
  return (
    <section aria-label={t("dashboard.adminOverview")} className="mt-4 grid grid-cols-12 gap-4">
      {periods.map(([label, p]) => (
        <div key={label} className="card-surface col-span-12 p-5 sm:col-span-4">
          <p className="text-xs font-medium text-foreground-muted">{t(label)}</p>
          <p className="num-xl mt-2">{money(p.current.revenue)}</p>
          <p className="mt-1 text-xs text-foreground-muted">
            {t("dashboard.netProfit")}: {money(p.current.netProfit)} · {p.current.bills} {t("dashboard.bills")}
            {" "}({p.deltas.revenue >= 0 ? "▲" : "▼"} {Math.abs(p.deltas.revenue)}%)
          </p>
        </div>
      ))}
      <div className="card-surface col-span-12 p-5 lg:col-span-4">
        <h2 className="text-[0.95rem] font-semibold tracking-tight">{t("dashboard.inventoryValue")}</h2>
        <p className="num-xl mt-2">{money(data.inventory.costValue)}</p>
        <p className="mt-1 text-xs text-foreground-muted">
          {t("dashboard.retailValue")}: {money(data.inventory.retailValue)} · {data.inventory.units} {t("dashboard.units")}
          {" "}· {data.inventory.lowStockCount} {t("dashboard.lowStock")}
        </p>
      </div>
      <div className="card-surface col-span-12 p-5 lg:col-span-4">
        <h2 className="mb-3 text-[0.95rem] font-semibold tracking-tight">{t("dashboard.bestSellers")}</h2>
        {data.bestSellers.length === 0 ? <p className="text-sm text-foreground-muted">{t("dashboard.noSales")}</p> : (
          <ul className="divide-y divide-border">
            {data.bestSellers.slice(0, 5).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0"><p className="truncate text-sm font-medium">{p.name}</p>
                <p className="truncate text-xs text-foreground-muted">{p.qty} {t("dashboard.units")} · {t("dashboard.netProfit")} {money(p.profit)}</p></div>
                <span className="tabular text-sm font-semibold">{money(p.net)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="card-surface col-span-12 p-5 lg:col-span-4">
        <h2 className="mb-3 text-[0.95rem] font-semibold tracking-tight">{t("dashboard.staffTransactions")}</h2>
        {data.staffTransactions.length === 0 ? <p className="text-sm text-foreground-muted">{t("dashboard.noSales")}</p> : (
          <ul className="divide-y divide-border">
            {data.staffTransactions.slice(0, 5).map((s) => (
              <li key={s.cashier} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0"><p className="truncate text-sm font-medium">{s.cashier}</p>
                <p className="truncate text-xs text-foreground-muted">{s.bills} {t("dashboard.bills")} · {t("dashboard.avgBill")} {money(s.avgBill)}</p></div>
                <span className="tabular text-sm font-semibold">{money(s.revenue)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
