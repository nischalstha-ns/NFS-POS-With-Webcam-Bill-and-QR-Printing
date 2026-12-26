"use client";

// Visible step indicator for the step-wise POS checkout (audit 42):
// 1 Products -> 2 Cart -> 3 Payment -> 4 Confirm. Shown on the main POS
// screen and on the Step 3 / Step 4 full-screen overlays so the cashier
// always knows where Enter will take them next.

import { Check } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import type { CheckoutStep } from "@/lib/checkoutMachine";

const STEP_KEYS = ["pos.stepProducts", "pos.stepCart", "pos.stepPayment", "pos.stepConfirm"] as const;

export function CheckoutSteps({ step }: { step: CheckoutStep }) {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("pos.stepOf", { step })} className="w-full">
      <ol className="flex items-center gap-1 sm:gap-2">
        {STEP_KEYS.map((key, i) => {
          const n = (i + 1) as CheckoutStep;
          const current = n === step;
          const done = n < step;
          return (
            <li key={key} className="flex flex-1 items-center gap-1 sm:gap-2" aria-current={current ? "step" : undefined}>
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                  current
                    ? "border-brand bg-brand text-brand-foreground"
                    : done
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-border text-foreground/40"
                }`}
              >
                {done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : n}
              </span>
              <span
                className={`truncate text-xs font-semibold sm:text-sm ${
                  current ? "text-foreground" : "text-foreground/40"
                }`}
              >
                {t(key)}
              </span>
              {n < 4 && <span aria-hidden="true" className={`h-px flex-1 ${done ? "bg-brand" : "bg-border"}`} />}
            </li>
          );
        })}
      </ol>
      <p className="mt-1.5 text-xs text-foreground/50" aria-live="polite">
        {t(`pos.stepHint${step}`)}
      </p>
    </nav>
  );
}
