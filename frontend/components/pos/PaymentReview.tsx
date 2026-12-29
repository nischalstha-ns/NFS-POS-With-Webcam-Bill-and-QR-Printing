"use client";

// Step 4 full-screen payment confirmation (PAYMENT_REVIEW state). The grand total is
// the dominant element — readable from across the counter. Keyboard contract
// (owned by the POS page + checkoutMachine): ENTER confirms once, BACKSPACE
// steps back to payment (Step 3) with everything preserved, digits type the cash received amount
// (Backspace then edits those digits first), F2 Cash, F3 eSewa, F4 FonePay,
// F5 QR (Nepal methods only when the admin enabled them), F6 Card, F7 Udharo.
// Buttons mirror every key for touch/mouse cashiers.


import { Banknote, CreditCard, NotebookPen, QrCode, Undo2, CheckCircle2 } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { paymentMethodKey } from "@/lib/enumLabels";
import { isNepalMethod, TENDER_FKEY, type NepalPaymentConfig } from "@/lib/nepalPayments";
import { NepalQrPanel } from "./NepalQrPanel";
import type { PaymentMethod, TenderMethod } from "@/lib/types";
import { udharoDueDate, udharoState } from "@/lib/udharo";
import { useFocusTrap } from "@/hooks/useKeyboard";

export interface PaymentReviewProps {
  shopName: string;
  /** Formatted money helper bound to the shop symbol. */
  money: (n: number) => string;
  /** Amount to collect now (0 when refunding). */
  collectTotal: number;
  /** Amount to refund (0 when collecting). */
  refundValue: number;
  refundMode: "CASH" | "CREDIT";
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  showTax: boolean;
  returnTotal: number;
  creditUse: number;
  dueToClear: number;
  itemCount: number;
  customerName: string;
  paymentMethod: PaymentMethod;
  onPaymentMethod: (m: PaymentMethod) => void;
  /** Cash received as typed (review digit entry edits this). */
  amountPaid: string;
  changeDue: number;
  shortNow: number;
  split: { method: PaymentMethod; amount: number }[] | null;
  /** Udharo (F7): paid-now part + its tender; due is derived. */
  hasCustomer: boolean;
  existingDue: number;
  creditLimit?: number | null;
  creditDueDays?: number | null;
  udharoAmountPaid: string;
  udharoPaidMethod: TenderMethod;
  /** Enabled Nepal methods (eSewa/FonePay/QR) with merchant QR config. */
  nepalMethods: NepalPaymentConfig[];
  processing: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function PaymentReview(p: PaymentReviewProps) {
  const { t, language } = useTranslation();
  // Move focus into the dialog so screen readers announce it and Enter /
  // Backspace land here; Tab is trapped inside. Escape/Enter/Backspace stay
  // owned by the POS state machine (escape: false) and the page restores
  // search focus on close/confirm (restoreFocus: false).
  const dialogRef = useFocusTrap<HTMLDivElement>(p.onCancel, {
    escape: false,
    initialFocus: "panel",
    restoreFocus: false,
  });
  const refunding = p.refundValue > 0;
  const headline = refunding ? p.refundValue : p.collectTotal;
  const nepalByMethod = new Map(p.nepalMethods.map((c) => [c.method, c]));
  const methodLabel = (m: PaymentMethod) => {
    const nepal = nepalByMethod.get(m as never);
    if (nepal) return nepal.label;
    const key = paymentMethodKey(m);
    return key ? t(key) : m;
  };
  const selectedNepal = !refunding && !p.split && isNepalMethod(p.paymentMethod)
    ? nepalByMethod.get(p.paymentMethod)
    : undefined;
  const udharo =
    !refunding && !p.split && p.paymentMethod === "UDHARO"
      ? udharoState({
          collectTotal: p.collectTotal,
          amountPaid: p.udharoAmountPaid,
          hasCustomer: p.hasCustomer,
          existingDue: p.existingDue,
          creditLimit: p.creditLimit,
        })
      : null;
  const udharoDue = udharo ? udharoDueDate(p.creditDueDays) : null;
  const splitNepal = !refunding && p.split
    ? p.split.flatMap((s) => {
        const c = isNepalMethod(s.method) ? nepalByMethod.get(s.method) : undefined;
        return c ? [{ config: c, amount: s.amount }] : [];
      })
    : [];

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[60] flex flex-col bg-background text-foreground outline-none"
      role="dialog"
      aria-modal="true"
      aria-label={t("pos.reviewTitle")}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 overflow-y-auto px-6 py-8">
        <header className="text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-foreground/50">
            {p.shopName || "Nischal Fancy Store"}
          </p>
          <h2 className="mt-1 text-xl font-bold uppercase tracking-widest">{t("pos.reviewTitle")}</h2>
        </header>

        <div className="text-center" aria-live="polite">
          <p className="text-sm font-medium uppercase tracking-widest text-foreground/50">
            {refunding ? t("pos.refundPayable") : t("pos.totalPayable")}
          </p>
          <p className="tabular mt-2 text-7xl font-extrabold leading-none tracking-tight text-brand sm:text-8xl">
            {p.money(headline)}
          </p>
          <p className="mt-3 text-sm text-foreground/60">
            {t("pos.itemsCount", { count: p.itemCount })}
            {" · "}
            {p.customerName || t("pos.walkIn")}
          </p>
        </div>

        <dl className="mx-auto w-full max-w-md space-y-1.5 border-y border-border py-4 text-base">
          <Row label={t("pos.subtotal")} value={p.money(p.subtotal)} />
          {p.discountAmount > 0 && <Row label={t("pos.discount")} value={`- ${p.money(p.discountAmount)}`} />}
          {p.showTax && p.taxAmount > 0 && <Row label={t("pos.gstIncluded")} value={p.money(p.taxAmount)} />}
          {p.returnTotal > 0 && <Row label={t("pos.returns")} value={`- ${p.money(p.returnTotal)}`} />}
          {p.creditUse > 0 && <Row label={t("pos.storeCreditUsed")} value={`- ${p.money(p.creditUse)}`} />}
          {p.dueToClear > 0 && <Row label={t("pos.previousDueCleared")} value={p.money(p.dueToClear)} />}
          <div className="border-t border-border pt-2">
            <Row label={refunding ? t("pos.refundPayable") : t("pos.grandTotal")} value={p.money(headline)} strong />
          </div>
          {p.split && p.split.length > 0 ? (
            p.split.map((s) => (
              <Row key={s.method} label={`${t("pos.paymentMethodLabel")}: ${methodLabel(s.method)}`} value={p.money(s.amount)} />
            ))
          ) : (
            <Row
              label={t("pos.paymentMethodLabel")}
              value={refunding ? (p.refundMode === "CREDIT" ? t("pos.storeCredit") : t("pos.cash")) : methodLabel(p.paymentMethod)}
            />
          )}
          {!refunding && p.paymentMethod === "CASH" && !p.split && (
            <>
              {/* Empty amount = full paid (audit 57): show the total as
                  paid with change 0, never a missing-number "—". */}
              <Row
                label={t("pos.amountReceived")}
                value={p.money(Number(p.amountPaid) > 0 ? Number(p.amountPaid) : p.collectTotal)}
              />
              <Row label={t("pos.change")} value={p.money(p.changeDue)} strong />
            </>
          )}
          {udharo && (
            <>
              <Row label={t("pos.customerLabel")} value={p.customerName || "—"} strong />
              <Row
                label={t("pos.udharoPaidNow")}
                value={
                  udharo.paidNow > 0
                    ? `${p.money(udharo.paidNow)} · ${methodLabel(p.udharoPaidMethod)}`
                    : p.money(0)
                }
              />
              <Row label={t("pos.udharoDue")} value={p.money(udharo.due)} strong />
              {udharoDue && (
                <Row
                  label={t("credit.colDueDate")}
                  value={udharoDue.date.toLocaleDateString(language, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                />
              )}
            </>
          )}
        </dl>

        {!refunding && p.shortNow > 0 && (
          <p className="mx-auto w-full max-w-md rounded-lg bg-warning/10 px-4 py-2.5 text-center text-sm font-medium text-warning">
            {t("pos.insufficientCash", { amount: p.money(p.shortNow) })}
          </p>
        )}
        {udharo && !p.hasCustomer && (
          <p role="alert" className="mx-auto w-full max-w-md rounded-lg bg-warning/10 px-4 py-2.5 text-center text-sm font-medium text-warning">
            {t("pos.udharoNeedsCustomer")}
          </p>
        )}
        {udharo && udharo.errors.includes("overpaid") && (
          <p role="alert" className="mx-auto w-full max-w-md rounded-lg bg-danger/10 px-4 py-2.5 text-center text-sm font-medium text-danger">
            {t("pos.udharoOverpaid")}
          </p>
        )}
        {udharo && udharo.overLimitBy > 0 && (
          <p role="alert" className="mx-auto w-full max-w-md rounded-lg bg-warning/10 px-4 py-2.5 text-center text-sm font-medium text-warning">
            {t("pos.udharoOverLimit", {
              projected: p.money(udharo.projectedDue),
              limit: p.money(p.creditLimit ?? 0),
            })}
          </p>
        )}
        {!refunding && p.paymentMethod === "CARD" && !p.split && (
          <p className="text-center text-sm text-foreground/60">{t("pos.cardConfirmNote")}</p>
        )}
        {selectedNepal && (
          <div className="mx-auto w-full max-w-md">
            <NepalQrPanel config={selectedNepal} amountLabel={p.money(p.collectTotal)} large />
          </div>
        )}
        {splitNepal.map(({ config, amount }) => (
          <div key={config.method} className="mx-auto w-full max-w-md">
            <NepalQrPanel config={config} amountLabel={p.money(amount)} />
          </div>
        ))}
        {p.error && (
          <p role="alert" className="mx-auto w-full max-w-md rounded-lg bg-danger/10 px-4 py-2.5 text-center text-sm font-medium text-danger">
            {p.error}
          </p>
        )}

        {!refunding && !p.split && (
          <div className="mx-auto flex w-full max-w-md flex-wrap gap-2" role="group" aria-label={t("pos.paymentMethodLabel")}>
            {(
              [
                ["CASH", Banknote, TENDER_FKEY.CASH],
                ...p.nepalMethods.map(
                  (c) => [c.method, QrCode, TENDER_FKEY[c.method]] as [PaymentMethod, typeof Banknote, string]
                ),
                ["CARD", CreditCard, TENDER_FKEY.CARD],
                ["UDHARO", NotebookPen, "F7"],
              ] as [PaymentMethod, typeof Banknote, string][]
            ).map(([m, Icon, fkey]) => (
              <button
                key={m}
                type="button"
                onClick={() => p.onPaymentMethod(m)}
                aria-pressed={p.paymentMethod === m}
                className={`${m === "UDHARO" ? "easy-big min-w-36 px-4 py-4 text-base " : "min-w-28 px-3 py-3 text-sm "}flex flex-1 items-center justify-center gap-2 rounded-xl border font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${
                  p.paymentMethod === m
                    ? "border-brand bg-brand text-brand-foreground"
                    : "border-border text-foreground/70 hover:bg-surface-muted"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {methodLabel(m)}
                <kbd className="text-[10px] opacity-60">{fkey}</kbd>
              </button>
            ))}
          </div>
        )}

        <div className="mx-auto grid w-full max-w-md grid-cols-2 gap-3">
          <button
            type="button"
            onClick={p.onCancel}
            disabled={p.processing}
            className="flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-4 text-base font-semibold text-foreground/80 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50"
          >
            <Undo2 className="h-5 w-5" aria-hidden="true" />
            {t("pos.backStep")}
          </button>
          <button
            type="button"
            onClick={p.onConfirm}
            disabled={p.processing}
            className="flex items-center justify-center gap-2 rounded-xl bg-brand px-4 py-4 text-base font-bold text-brand-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50"
          >
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            {p.processing ? t("pos.processing") : t("pos.confirmPayment")}
          </button>
        </div>
        <p className="text-center text-xs text-foreground/50">{t("pos.reviewHint")}</p>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between ${strong ? "font-bold" : ""}`}>
      <dt className="text-foreground/60">{label}</dt>
      <dd className="tabular">{value}</dd>
    </div>
  );
}
