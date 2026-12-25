"use client";

// Merchant QR display for Nepal payments (eSewa / FonePay / bank QR): the
// customer scans with their own app and pays the exact amount; the cashier
// confirms receipt manually before finalizing — the QR alone never confirms
// payment. Falls back to account-ID text when no QR image is uploaded.

import { useTranslation } from "@/components/I18nProvider";
import { paymentQrSrc, type NepalPaymentConfig } from "@/lib/nepalPayments";

export function NepalQrPanel({
  config,
  amountLabel,
  large = false,
}: {
  config: NepalPaymentConfig;
  /** Formatted amount to collect, e.g. "Rs. 5,450.00". */
  amountLabel: string;
  large?: boolean;
}) {
  const { t } = useTranslation();
  const src = paymentQrSrc(config.qrFile);
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-border bg-surface px-4 py-4 text-center">
      <p className="text-sm font-semibold text-foreground">
        {config.label}
        {config.merchantName ? ` · ${config.merchantName}` : ""}
      </p>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- authenticated API image
        <img
          src={src}
          alt={`${config.label} QR`}
          className={`${large ? "h-64 w-64" : "h-48 w-48"} rounded-lg bg-white object-contain p-2`}
        />
      ) : (
        <p className="max-w-sm text-sm text-warning">{t("pos.nepalNoQr")}</p>
      )}
      <p className="tabular text-lg font-bold text-foreground">{amountLabel}</p>
      {config.accountId && (
        <p className="tabular text-sm text-foreground/70">{t("pos.nepalAccount", { account: config.accountId })}</p>
      )}
      {config.instructions && <p className="max-w-sm text-sm text-foreground/60">{config.instructions}</p>}
      <p className="max-w-sm text-xs text-foreground/50">
        {t("pos.nepalScanNote", { label: config.label, amount: amountLabel })}
      </p>
    </div>
  );
}
