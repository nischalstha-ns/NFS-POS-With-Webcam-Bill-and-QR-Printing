"use client";

// Shared Phase B UI: tt() i18n wrapper (real locales first, PHASE_B_STRINGS
// fallback until the integrator adds the keys), big-target money input,
// payment modal, search box and loading/error/empty states. Keyboard/Enter
// first; Easy Mode enlarges targets beyond the global easy-mode CSS.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Bits";
import { useEasyMode } from "@/hooks/useEasyMode";
import { phaseBFallback } from "@/lib/phaseB";
import type { TranslationKey } from "@/lib/i18n";

/** Translate a Phase B key: locale dictionary wins once the integrator adds
 *  the key; until then the built-in en/ne/es fallback renders (never the raw
 *  key). Existing keys (common.*) pass straight through. */
export function usePhaseBT() {
  const { t, language } = useTranslation();
  const tt = (key: string, params?: Record<string, string | number>): string => {
    const fromLocale = t(key as TranslationKey, params);
    return fromLocale !== key ? fromLocale : phaseBFallback(language, key, params);
  };
  return { tt, language };
}

export function PageShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-foreground/60">{subtitle}</p>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function LoadingState() {
  const { tt } = usePhaseBT();
  return (
    <p role="status" className="py-10 text-center text-sm text-foreground/50">
      {tt("common.loading")}…
    </p>
  );
}

export function ErrorState({ onRetry }: { onRetry: () => void }) {
  const { tt } = usePhaseBT();
  return (
    <div className="py-10 text-center">
      <p role="alert" className="text-sm text-danger">
        {tt("common.loadFailed")}
      </p>
      <Button variant="secondary" className="mt-3" onClick={onRetry}>
        {tt("common.retry")}
      </Button>
    </div>
  );
}

export function PhaseBEmpty({ title }: { title: string }) {
  return <EmptyState title={title} />;
}

export function SearchBox({
  value,
  onChange,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  ariaLabel: string;
}) {
  const { easy } = useEasyMode();
  return (
    <div className={`flex items-center gap-2 rounded-lg border border-border px-3 ${easy ? "py-3" : "py-2"}`}>
      <Search className="h-5 w-5 shrink-0 text-foreground/40" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={`w-full bg-transparent text-foreground outline-none placeholder:text-foreground/40 ${easy ? "text-lg" : "text-sm"}`}
      />
    </div>
  );
}

/** Big numeric input: phone keypad (inputMode decimal), Enter submits the
 *  enclosing form. `big` for Easy Mode / primary money fields. */
export function MoneyField({
  label,
  value,
  onChange,
  hint,
  error,
  autoFocus,
  inputRef,
  ariaLabel,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  error?: string;
  autoFocus?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  ariaLabel?: string;
}) {
  const { easy } = useEasyMode();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={`font-medium text-foreground ${easy ? "text-lg" : "text-sm"}`}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        step="0.01"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel ?? label}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={`w-full rounded-lg border border-border bg-surface px-3 font-semibold tabular-nums text-foreground placeholder:text-foreground/40 hover:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand ${
          easy ? "min-h-[60px] text-2xl" : "min-h-[48px] text-xl"
        } ${error ? "border-danger focus:ring-danger" : ""}`}
      />
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-foreground/60">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function NoteField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const { easy } = useEasyMode();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={`font-medium text-foreground ${easy ? "text-lg" : "text-sm"}`}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className={`w-full rounded-lg border border-border bg-surface px-3 text-foreground placeholder:text-foreground/40 hover:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand ${
          easy ? "min-h-[56px] text-lg" : "min-h-[44px] text-sm"
        }`}
      />
    </div>
  );
}

/**
 * Record-a-payment modal (supplier payable + udharo). Amount prefilled with
 * the full due, Enter saves. `maxAmount` blocks overpayment (udharo);
 * omit it where an advance is legitimate (supplier).
 */
export function PaymentModal({
  title,
  owesLabel,
  dueFormatted,
  initialAmount,
  maxAmount,
  withNote = true,
  busy,
  onClose,
  onSubmit,
}: {
  title: string;
  owesLabel: string;
  dueFormatted: string;
  initialAmount: number;
  maxAmount?: number;
  withNote?: boolean;
  busy: boolean;
  onClose: () => void;
  onSubmit: (amount: number, note: string) => Promise<void>;
}) {
  const { tt } = usePhaseBT();
  const { easy } = useEasyMode();
  const [amount, setAmount] = useState(initialAmount > 0 ? String(initialAmount) : "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    amountRef.current?.focus();
    amountRef.current?.select();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return setError(tt("phaseB.errAmountPositive"));
    if (maxAmount !== undefined && n > maxAmount + 0.005) return setError(tt("phaseB.errAmountTooMuch"));
    setError(undefined);
    await onSubmit(n, note.trim());
  }

  return (
    <Modal title={title} onClose={onClose} size="sm">
      <p className={`mb-4 text-foreground/70 ${easy ? "text-lg" : "text-sm"}`}>
        {owesLabel}
        <span className="font-semibold text-foreground">{dueFormatted}</span>
      </p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <MoneyField
          label={tt("phaseB.amount")}
          value={amount}
          onChange={setAmount}
          error={error}
          inputRef={amountRef}
        />
        {withNote && <NoteField label={tt("phaseB.note")} value={note} onChange={setNote} />}
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose} className={easy ? "min-h-[56px] px-6 text-lg" : undefined}>
            {tt("phaseB.cancel")}
          </Button>
          <Button type="submit" disabled={busy} className={easy ? "min-h-[56px] px-6 text-lg" : undefined}>
            {tt("phaseB.recordPayment")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** True when an API error means "endpoint not built yet" (parallel backend),
 *  so callers may fall back to the pre-existing endpoint safely. */
export function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { status?: number }).status === 404;
}
