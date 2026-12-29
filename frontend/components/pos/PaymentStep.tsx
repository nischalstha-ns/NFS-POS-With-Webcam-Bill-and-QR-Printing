"use client";

// Step 3 of the step-wise POS checkout (audit 42): payment method + amount
// received, as its own full-screen step between cart review (Step 2) and
// the confirm review (Step 4). Enter advances to confirm, Backspace/Esc
// goes back to the cart — the page + checkoutMachine own those keys.
// F2 Cash, F3 eSewa, F4 FonePay, F5 QR, F6 Card, F7 Udharo; arrows cycle.

import { useEffect, useRef, type ReactNode } from "react";
import { Banknote, CreditCard, NotebookPen, QrCode, Split, Undo2, ArrowRight } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { paymentMethodKey } from "@/lib/enumLabels";
import { isNepalMethod, METHOD_FKEY, paymentMethodsFor, type NepalPaymentConfig } from "@/lib/nepalPayments";
import { UdharoPanel } from "./UdharoPanel";
import { NepalQrPanel } from "./NepalQrPanel";
import type { PaymentMethod, TenderMethod } from "@/lib/types";
import { useFocusTrap } from "@/hooks/useKeyboard";

export interface PaymentStepProps {
  shopName: string;
  money: (n: number) => string;
  collectTotal: number;
  refundValue: number;
  itemCount: number;
  customerName: string;
  paymentMethod: PaymentMethod;
  onPaymentMethod: (m: PaymentMethod) => void;
  tenderMethods: TenderMethod[];
  nepalMethods: NepalPaymentConfig[];
  amountPaid: string;
  onAmountPaid: (v: string) => void;
  amountLabel: string;
  /** Full grand total shown in the empty field: Enter = full paid. */
  amountPlaceholder: string;
  onPaidInFull: () => void;
  /** Short cash + customer: put the rest on Udharo instead. */
  onUseUdharo: () => void;
  changeDue: number;
  shortNow: number;
  splitAmounts: Record<TenderMethod, string>;
  onSplitAmount: (m: TenderMethod, v: string) => void;
  onSplitPaidInFull: (m: TenderMethod) => void;
  splitRemaining: number;
  splitValid: boolean;
  /** Udharo (F7): customer + optional paid-now part. */
  hasCustomer: boolean;
  existingDue: number;
  creditLimit?: number | null;
  creditDueDays?: number | null;
  udharoAmountPaid: string;
  onUdharoAmountPaid: (v: string) => void;
  udharoPaidMethod: TenderMethod;
  onUdharoPaidMethod: (m: TenderMethod) => void;
  /** Back to the cart step with the customer picker focused. */
  onAddCustomer: () => void;
  error: string | null;
  /** Card-terminal widget (page-owned), shown for CARD when configured. */
  terminalNode?: ReactNode;
  onContinue: () => void;
  onBack: () => void;
}

export function PaymentStep(p: PaymentStepProps) {
  const { t } = useTranslation();
  const dialogRef = useFocusTrap<HTMLDivElement>(p.onBack, {
    escape: false,
    initialFocus: "panel",
    restoreFocus: false,
  });
  const amountRef = useRef<HTMLInputElement>(null);
  const udharoAmountRef = useRef<HTMLInputElement>(null);
  const methodRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const refunding = p.refundValue > 0;
  const headline = refunding ? p.refundValue : p.collectTotal;
  const nepalByMethod = new Map(p.nepalMethods.map((c) => [c.method, c]));
  const methodLabel = (m: PaymentMethod) => {
    if (m === "SPLIT") return t("pos.splitPayment");
    const nepal = nepalByMethod.get(m as never);
    if (nepal) return nepal.label;
    const key = paymentMethodKey(m);
    return key ? t(key) : m;
  };
  const methods: PaymentMethod[] = paymentMethodsFor(p.nepalMethods.map((c) => c.method));
  const selectedNepal =
    !refunding && isNepalMethod(p.paymentMethod) ? nepalByMethod.get(p.paymentMethod) : undefined;

  // Focus the amount field for cash so the cashier can type immediately;
  // other methods focus their button so arrows/Enter are predictable.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (p.paymentMethod === "CASH" && !refunding) amountRef.current?.focus();
      else if (p.paymentMethod === "UDHARO" && p.hasCustomer && !refunding)
        udharoAmountRef.current?.focus();
      else methodRefs.current[Math.max(0, methods.indexOf(p.paymentMethod))]?.focus();
    });
    return () => cancelAnimationFrame(id);
    // Only on mount / method change, not on every amount keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.paymentMethod, p.hasCustomer, refunding]);

  const onMethodKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
    const next = (idx + delta + methods.length) % methods.length;
    p.onPaymentMethod(methods[next]);
    requestAnimationFrame(() => methodRefs.current[next]?.focus());
  };

  const iconFor = (m: PaymentMethod) =>
    m === "CASH"
      ? Banknote
      : m === "CARD"
        ? CreditCard
        : m === "SPLIT"
          ? Split
          : m === "UDHARO"
            ? NotebookPen
            : QrCode;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-[60] flex flex-col bg-background text-foreground outline-none"
      role="dialog"
      aria-modal="true"
      aria-label={t("pos.paymentStepTitle")}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-5 overflow-y-auto px-6 py-8">
        <header className="text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-foreground/50">
            {p.shopName || "Nischal Fancy Store"}
          </p>
          <h2 className="mt-1 text-xl font-bold uppercase tracking-widest">{t("pos.paymentStepTitle")}</h2>
          <p className="tabular mt-3 text-5xl font-extrabold leading-none tracking-tight text-brand sm:text-6xl">
            {p.money(headline)}
          </p>
          <p className="mt-2 text-sm text-foreground/60">
            {refunding ? t("pos.refundPayable") : t("pos.totalPayable")}
            {" · "}
            {t("pos.itemsCount", { count: p.itemCount })}
            {" · "}
            {p.customerName || t("pos.walkIn")}
          </p>
        </header>

        {!refunding && (
          <div
            className="mx-auto flex w-full max-w-xl flex-wrap gap-2"
            role="group"
            aria-label={t("pos.paymentMethodLabel")}
          >
            {methods.map((m, idx) => {
              const Icon = iconFor(m);
              const fkey = METHOD_FKEY[m] ?? "";
              return (
                <button
                  key={m}
                  ref={(el) => {
                    methodRefs.current[idx] = el;
                  }}
                  type="button"
                  onClick={() => p.onPaymentMethod(m)}
                  onKeyDown={(e) => onMethodKeyDown(e, idx)}
                  aria-pressed={p.paymentMethod === m}
                  className={`${m === "UDHARO" ? "easy-big min-w-36 px-4 py-4 text-base " : "min-w-28 px-3 py-3 text-sm "}flex flex-1 items-center justify-center gap-2 rounded-xl border font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${
                    p.paymentMethod === m
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border text-foreground/70 hover:bg-surface-muted"
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {methodLabel(m)}
                  {fkey && <kbd className="text-[10px] opacity-60">{fkey}</kbd>}
                </button>
              );
            })}
          </div>
        )}

        {!refunding && p.paymentMethod === "CASH" && (
          <div className="mx-auto w-full max-w-md">
            <label className="block text-sm font-medium text-foreground/70" htmlFor="pos-step-amount">
              {p.amountLabel}
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="pos-step-amount"
                ref={amountRef}
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={p.amountPaid}
                placeholder={p.amountPlaceholder}
                onChange={(e) => p.onAmountPaid(e.target.value)}
                className="tabular w-full rounded-xl border border-border bg-surface px-4 py-3 text-2xl font-bold focus:outline-none focus:ring-2 focus:ring-brand"
              />
              <button
                type="button"
                onClick={p.onPaidInFull}
                disabled={p.collectTotal === 0}
                className="shrink-0 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
              >
                {t("pos.paidInFull")}
              </button>
            </div>
            <p className="mt-1.5 text-xs text-foreground/50">{t("pos.amountReceivedHint")}</p>
            {p.changeDue > 0 && (
              <p className="mt-2 text-center text-lg font-bold text-success" aria-live="polite">
                {t("pos.change")}: {p.money(p.changeDue)}
              </p>
            )}
            {p.shortNow > 0 && (
              <div className="mt-2 rounded-lg bg-warning/10 px-4 py-2.5 text-center" aria-live="polite">
                <p className="text-sm font-medium text-warning">
                  {t("pos.insufficientCash", { amount: p.money(p.shortNow) })}
                </p>
                {p.hasCustomer && (
                  <button
                    type="button"
                    onClick={p.onUseUdharo}
                    className="mt-2 rounded-lg border border-warning/50 px-3 py-1.5 text-sm font-semibold text-warning hover:bg-warning/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {t("pos.useUdharoForRest")}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {!refunding && p.paymentMethod === "UDHARO" && (
          <div className="mx-auto w-full max-w-md">
            <UdharoPanel
              large
              money={p.money}
              collectTotal={p.collectTotal}
              hasCustomer={p.hasCustomer}
              customerName={p.customerName}
              existingDue={p.existingDue}
              creditLimit={p.creditLimit}
              creditDueDays={p.creditDueDays}
              amountPaid={p.udharoAmountPaid}
              onAmountPaid={p.onUdharoAmountPaid}
              paidMethod={p.udharoPaidMethod}
              onPaidMethod={p.onUdharoPaidMethod}
              tenderMethods={p.tenderMethods}
              methodLabel={methodLabel}
              onAddCustomer={p.onAddCustomer}
              amountRef={udharoAmountRef}
            />
          </div>
        )}

        {!refunding && p.paymentMethod === "SPLIT" && (
          <div className="mx-auto flex w-full max-w-md flex-col gap-2">
            {p.tenderMethods.map((m) => (
              <div key={m} className="flex items-end gap-2">
                <label className="flex-1 text-sm font-medium text-foreground/70">
                  {methodLabel(m)}
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    value={p.splitAmounts[m]}
                    onChange={(e) => p.onSplitAmount(m, e.target.value)}
                    className="tabular mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-brand"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => p.onSplitPaidInFull(m)}
                  disabled={p.splitRemaining <= 0}
                  className="shrink-0 rounded-lg border border-border px-3 py-2.5 text-sm font-semibold hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
                >
                  {t("pos.paidInFull")}
                </button>
              </div>
            ))}
            {p.splitRemaining > 0 ? (
              <p className="text-sm font-medium text-warning">{t("pos.splitRemaining", { amount: p.money(p.splitRemaining) })}</p>
            ) : !p.splitValid ? (
              <p className="text-sm font-medium text-danger">{t("pos.splitInvalid")}</p>
            ) : p.changeDue > 0 ? (
              <p className="text-sm font-medium text-success">
                {t("pos.change")}: {p.money(p.changeDue)}
              </p>
            ) : null}
            {p.nepalMethods
              .filter((c) => (Number(p.splitAmounts[c.method]) || 0) > 0)
              .map((c) => (
                <NepalQrPanel key={c.method} config={c} amountLabel={p.money(Number(p.splitAmounts[c.method]) || 0)} />
              ))}
          </div>
        )}

        {selectedNepal && (
          <div className="mx-auto w-full max-w-md">
            <NepalQrPanel config={selectedNepal} amountLabel={p.money(p.collectTotal)} large />
          </div>
        )}
        {!refunding && p.paymentMethod === "CARD" && (
          <>
            <p className="text-center text-sm text-foreground/60">{t("pos.cardConfirmNote")}</p>
            {p.terminalNode}
          </>
        )}
        {p.error && (
          <p role="alert" className="mx-auto w-full max-w-md rounded-lg bg-danger/10 px-4 py-2.5 text-center text-sm font-medium text-danger">
            {p.error}
          </p>
        )}

        <div className="mx-auto grid w-full max-w-md grid-cols-2 gap-3">
          <button
            type="button"
            onClick={p.onBack}
            className="flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-4 text-base font-semibold text-foreground/80 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            <Undo2 className="h-5 w-5" aria-hidden="true" />
            {t("pos.backStep")}
          </button>
          <button
            type="button"
            onClick={p.onContinue}
            className="flex items-center justify-center gap-2 rounded-xl bg-brand px-4 py-4 text-base font-bold text-brand-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            {t("pos.continueEnter")}
            <ArrowRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <p className="text-center text-xs text-foreground/50">{t("pos.stepHint3")}</p>
      </div>
    </div>
  );
}
