"use client";

// Udharo (उधारो) credit-sale panel, shared by the checkout sidebar
// (compact) and the full-screen PaymentStep (large). Customer is required;
// paid-now is optional (empty = full due); the due amount is the headline.
// Credit-limit breach is a plain warning here — the server 409 is final.

import type { RefObject } from "react";
import { NotebookPen, UserPlus } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { udharoDueDate, udharoState } from "@/lib/udharo";
import type { PaymentMethod, TenderMethod } from "@/lib/types";

export interface UdharoPanelProps {
  money: (n: number) => string;
  collectTotal: number;
  hasCustomer: boolean;
  customerName: string;
  /** Existing due excluding any old due folded into this bill. */
  existingDue: number;
  creditLimit?: number | null;
  creditDueDays?: number | null;
  /** Paid-now amount as typed; empty = 0 (full udharo). */
  amountPaid: string;
  onAmountPaid: (v: string) => void;
  paidMethod: TenderMethod;
  onPaidMethod: (m: TenderMethod) => void;
  tenderMethods: TenderMethod[];
  methodLabel: (m: PaymentMethod) => string;
  /** Focus/open the customer picker (sidebar) or go back to it (step). */
  onAddCustomer?: () => void;
  large?: boolean;
  amountRef?: RefObject<HTMLInputElement | null>;
}

export function UdharoPanel({
  money,
  collectTotal,
  hasCustomer,
  customerName,
  existingDue,
  creditLimit,
  creditDueDays,
  amountPaid,
  onAmountPaid,
  paidMethod,
  onPaidMethod,
  tenderMethods,
  methodLabel,
  onAddCustomer,
  large,
  amountRef,
}: UdharoPanelProps) {
  const { t, language } = useTranslation();
  const state = udharoState({
    collectTotal: collectTotal,
    amountPaid: amountPaid,
    hasCustomer: hasCustomer,
    existingDue: existingDue,
    creditLimit: creditLimit,
  });
  const { date, days } = udharoDueDate(creditDueDays);
  const dateLabel = date.toLocaleDateString(language, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  if (!hasCustomer) {
    return (
      <div
        role="alert"
        className={`flex flex-col items-center gap-3 rounded-xl bg-warning/10 text-center ${
          large ? "px-5 py-5" : "px-4 py-3"
        }`}
      >
        <p className={`font-medium text-warning ${large ? "text-base" : "text-sm"}`}>
          {t("pos.udharoNeedsCustomer")}
        </p>
        {onAddCustomer && (
          <button
            type="button"
            onClick={onAddCustomer}
            className="easy-big flex items-center gap-2 rounded-xl bg-brand px-5 py-3 text-base font-bold text-brand-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            <UserPlus className="h-5 w-5" aria-hidden="true" />
            {t("pos.udharoAddCustomer")}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`flex flex-col ${large ? "gap-4" : "gap-3"}`}>
      <p className={`flex items-center gap-2 font-semibold ${large ? "text-base" : "text-sm"}`}>
        <NotebookPen className="h-4 w-4 text-brand" aria-hidden="true" />
        {t("pos.udharoForCustomer", { name: customerName })}
      </p>
      <div>
        <label
          className="block text-sm font-medium text-foreground/70"
          htmlFor={large ? "pos-step-udharo-paid" : "pos-sidebar-udharo-paid"}
        >
          {t("pos.udharoPaidNow")}
        </label>
        <input
          id={large ? "pos-step-udharo-paid" : "pos-sidebar-udharo-paid"}
          ref={amountRef}
          type="number"
          min={0}
          step="0.01"
          inputMode="decimal"
          placeholder="0"
          value={amountPaid}
          onChange={(e) => onAmountPaid(e.target.value)}
          className={`tabular mt-1.5 w-full rounded-xl border border-border bg-surface px-4 font-bold focus:outline-none focus:ring-2 focus:ring-brand ${
            large ? "py-3 text-2xl" : "py-2.5 text-lg"
          }`}
        />
        <p className="mt-1.5 text-xs text-foreground/50">{t("pos.udharoPaidNowHint")}</p>
      </div>

      {state.paidNow > 0 && (
        <div>
          <p className="text-sm font-medium text-foreground/70">{t("pos.udharoPaidNowMethod")}</p>
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label={t("pos.udharoPaidNowMethod")}>
            {tenderMethods.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={paidMethod === m}
                onClick={() => onPaidMethod(m)}
                className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${
                  paidMethod === m
                    ? "border-brand bg-brand text-brand-foreground"
                    : "border-border text-foreground/70 hover:bg-surface-muted"
                }`}
              >
                {methodLabel(m)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="text-center" aria-live="polite">
        <p className="text-sm font-medium uppercase tracking-widest text-foreground/50">
          {t("pos.udharoDue")}
        </p>
        <p
          className={`tabular font-extrabold leading-none tracking-tight text-warning ${
            large ? "mt-1 text-5xl" : "mt-0.5 text-3xl"
          }`}
        >
          {money(state.due)}
        </p>
        <p className="mt-1.5 text-sm text-foreground/60">
          {t("pos.udharoDueDate", { date: dateLabel, days })}
        </p>
      </div>

      {state.errors.includes("overpaid") && (
        <p role="alert" className="rounded-lg bg-danger/10 px-4 py-2.5 text-center text-sm font-medium text-danger">
          {t("pos.udharoOverpaid")}
        </p>
      )}
      {state.overLimitBy > 0 && (
        <p role="alert" className="rounded-lg bg-warning/10 px-4 py-2.5 text-center text-sm font-medium text-warning">
          {t("pos.udharoOverLimit", {
            projected: money(state.projectedDue),
            limit: money(creditLimit ?? 0),
          })}
        </p>
      )}
    </div>
  );
}
