"use client";

// Credit (udharo) reporting (CREDIT-003..005): outstanding / overdue /
// over-limit summary, overdue bills, and a per-customer ledger with running
// balance. Mounted on the Udharo page.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/components/I18nProvider";
import { tx } from "@/lib/advanced";
import { formatMoney } from "@/lib/format";
import { fetchCreditReport, fetchLedger, fetchOverdue } from "@/lib/credit";

export function CreditPanel({ sym }: { sym: string }) {
  const { t } = useTranslation();
  const [ledgerCustomerId, setLedgerCustomerId] = useState<number | null>(null);
  const report = useQuery({ queryKey: ["credit-report"], queryFn: fetchCreditReport, retry: false });
  const overdue = useQuery({ queryKey: ["credit-overdue"], queryFn: fetchOverdue });
  const ledger = useQuery({
    queryKey: ["credit-ledger", ledgerCustomerId],
    queryFn: () => fetchLedger(ledgerCustomerId as number),
    enabled: ledgerCustomerId != null,
  });
  const money = (n: number) => formatMoney(n, sym);

  return (
    <Card className="p-5">
      <h2 className="mb-3 text-lg font-semibold text-foreground">
        {tx(t, "credit.title", "Credit report")}
      </h2>
      {report.data && (
        <div className="mb-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <div><p className="text-foreground/60">{tx(t, "credit.outstanding", "Outstanding")}</p><p className="text-lg font-semibold">{money(report.data.outstanding)}</p></div>
          <div><p className="text-foreground/60">{tx(t, "credit.overdueTotal", "Overdue")}</p><p className="text-lg font-semibold text-danger">{money(report.data.totalOverdue)}</p></div>
          <div><p className="text-foreground/60">{tx(t, "credit.customersWithDue", "Customers with due")}</p><p className="text-lg font-semibold">{report.data.customersWithDue}</p></div>
          <div><p className="text-foreground/60">{tx(t, "credit.overLimit", "Over credit limit")}</p><p className="text-lg font-semibold">{report.data.overLimitCount}</p></div>
          <div><p className="text-foreground/60">{tx(t, "credit.given", "Credit given (all time)")}</p><p className="font-semibold">{money(report.data.period.creditGiven)}</p></div>
          <div><p className="text-foreground/60">{tx(t, "credit.repaid", "Repaid (all time)")}</p><p className="font-semibold">{money(report.data.period.repaid)}</p></div>
        </div>
      )}
      {report.isError && (
        <p className="mb-3 text-sm text-foreground/60">
          {tx(t, "credit.reportNeedsReportsPerm", "The full credit report needs the reports permission; overdue bills are below.")}
        </p>
      )}

      <h3 className="mb-2 font-semibold text-foreground">{tx(t, "credit.overdueBills", "Overdue bills")}</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-left text-sm">
          <thead><tr className="text-xs uppercase text-foreground/50">
            <th className="py-2 pr-4">{tx(t, "credit.colCustomer", "Customer")}</th>
            <th className="py-2 pr-4">{tx(t, "credit.colBill", "Bill")}</th>
            <th className="py-2 pr-4">{tx(t, "credit.colRemaining", "Remaining")}</th>
            <th className="py-2 pr-4">{tx(t, "credit.colDueDate", "Due date")}</th>
            <th className="py-2 pr-4">{tx(t, "credit.colOverdueDays", "Days overdue")}</th>
            <th className="py-2" />
          </tr></thead>
          <tbody className="divide-y divide-border">
            {(overdue.data?.overdue ?? []).map((row) => (
              <tr key={row.invoiceId}>
                <td className="py-2 pr-4">{row.customerName} · {row.customerPhone}</td>
                <td className="py-2 pr-4">{row.invoiceNumber}</td>
                <td className="py-2 pr-4 font-semibold">{money(row.remaining)}</td>
                <td className="py-2 pr-4">{new Date(row.dueDate).toLocaleDateString()}</td>
                <td className="py-2 pr-4 text-danger">{row.overdueDays}</td>
                <td className="py-2">
                  <Button variant="secondary" onClick={() => setLedgerCustomerId(row.customerId)}>
                    {tx(t, "credit.viewLedger", "Ledger")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!overdue.isLoading && (overdue.data?.overdue.length ?? 0) === 0 && (
          <p className="py-4 text-center text-sm text-foreground/50">{tx(t, "credit.noOverdue", "No overdue udharo. Ramro!")}</p>
        )}
      </div>

      {report.data && report.data.customers.length > 0 && (
        <>
          <h3 className="mb-2 mt-5 font-semibold text-foreground">{tx(t, "credit.byCustomer", "By customer")}</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-sm">
              <thead><tr className="text-xs uppercase text-foreground/50">
                <th className="py-2 pr-4">{tx(t, "credit.colCustomer", "Customer")}</th>
                <th className="py-2 pr-4">{tx(t, "credit.colDue", "Due")}</th>
                <th className="py-2 pr-4">{tx(t, "credit.colLimit", "Limit")}</th>
                <th className="py-2 pr-4">{tx(t, "credit.colAvailable", "Available")}</th>
                <th className="py-2 pr-4">{tx(t, "credit.colNextDue", "Next due")}</th>
                <th className="py-2" />
              </tr></thead>
              <tbody className="divide-y divide-border">
                {report.data.customers.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-4">{row.name} · {row.phone}</td>
                    <td className={`py-2 pr-4 font-semibold ${row.overLimit ? "text-danger" : ""}`}>{money(row.totalDue)}</td>
                    <td className="py-2 pr-4">{row.creditLimit == null ? tx(t, "credit.unlimited", "Unlimited") : money(row.creditLimit)}</td>
                    <td className="py-2 pr-4">{row.creditAvailable == null ? "—" : money(row.creditAvailable)}</td>
                    <td className="py-2 pr-4">{row.nextDueDate ? new Date(row.nextDueDate).toLocaleDateString() : "—"}</td>
                    <td className="py-2">
                      <Button variant="secondary" onClick={() => setLedgerCustomerId(row.id)}>
                        {tx(t, "credit.viewLedger", "Ledger")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {ledgerCustomerId != null && ledger.data && (
        <div className="mt-5">
          <h3 className="mb-2 font-semibold text-foreground">
            {tx(t, "credit.ledgerTitle", "Ledger — {name}", { name: ledger.data.customer.name })}
          </h3>
          {!ledger.data.reconciles && (
            <p className="mb-2 text-sm text-warning">
              {tx(t, "credit.ledgerDrift", "Note: old entries do not fully add up to the current due (legacy/manual balance).")}
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-sm">
              <thead><tr className="text-xs uppercase text-foreground/50">
                <th className="py-2 pr-4">{tx(t, "credit.colWhen", "When")}</th>
                <th className="py-2 pr-4">{tx(t, "credit.colEntry", "Entry")}</th>
                <th className="py-2 pr-4">{tx(t, "credit.colChange", "Change")}</th>
                <th className="py-2">{tx(t, "credit.colBalance", "Running due")}</th>
              </tr></thead>
              <tbody className="divide-y divide-border">
                {ledger.data.events.map((event, i) => (
                  <tr key={`${event.at}-${i}`}>
                    <td className="py-2 pr-4 text-foreground/70">{new Date(event.at).toLocaleString()}</td>
                    <td className="py-2 pr-4">{event.label}{event.by ? ` · ${event.by}` : ""}</td>
                    <td className="py-2 pr-4">{event.delta === 0 ? "—" : `${event.delta > 0 ? "+" : ""}${money(event.delta)}`}</td>
                    <td className="py-2 font-semibold">{money(event.runningBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
