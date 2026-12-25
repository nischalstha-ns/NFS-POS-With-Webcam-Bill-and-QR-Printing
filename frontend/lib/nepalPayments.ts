// Nepal payment methods (eSewa / FonePay / generic bank QR) — admin-configured
// in Settings > Payments. The customer pays from their own app by scanning
// the merchant QR; the cashier confirms receipt manually (no gateway API,
// never auto-confirmed). Mirrors backend/src/lib/nepalPayments.js: config
// lives as prefixed columns on ShopSettings.

import type { NepalMethod, ShopSettings } from "./types";

export interface NepalPaymentConfig {
  method: NepalMethod;
  enabled: boolean;
  /** Display label (admin-customised, falls back to the brand name). */
  label: string;
  accountId: string;
  merchantName: string;
  qrFile: string | null;
  instructions: string;
}

const META: { method: NepalMethod; prefix: "esewa" | "fonepay" | "qr"; defaultLabel: string }[] = [
  { method: "ESEWA", prefix: "esewa", defaultLabel: "eSewa" },
  { method: "FONEPAY", prefix: "fonepay", defaultLabel: "FonePay" },
  { method: "QR", prefix: "qr", defaultLabel: "QR Payment" },
];

export const NEPAL_METHODS: NepalMethod[] = META.map((m) => m.method);
export const isNepalMethod = (method: string): method is NepalMethod =>
  (NEPAL_METHODS as string[]).includes(method);

/** Review-screen shortcut per Nepal method (F2/F3/F4 are Cash/UPI/Card). */
export const NEPAL_FKEY: Record<NepalMethod, string> = { ESEWA: "F5", FONEPAY: "F6", QR: "F7" };

export function nepalPaymentConfig(
  settings: Partial<ShopSettings> | null | undefined,
  method: NepalMethod
): NepalPaymentConfig {
  const meta = META.find((m) => m.method === method)!;
  const p = meta.prefix;
  const s = settings ?? ({} as Partial<ShopSettings>);
  const label = s[`${p}Label`]?.trim();
  return {
    method,
    enabled: Boolean(s[`${p}Enabled`]),
    label: label || meta.defaultLabel,
    accountId: s[`${p}AccountId`] ?? "",
    merchantName: s[`${p}MerchantName`] ?? "",
    qrFile: s[`${p}QrFile`] ?? null,
    instructions: s[`${p}Instructions`] ?? "",
  };
}

export const nepalPaymentConfigs = (
  settings: Partial<ShopSettings> | null | undefined
): NepalPaymentConfig[] => META.map((m) => nepalPaymentConfig(settings, m.method));

/** Enabled methods only — what POS may offer. Disabled = hidden. */
export const enabledNepalPayments = (
  settings: Partial<ShopSettings> | null | undefined
): NepalPaymentConfig[] => nepalPaymentConfigs(settings).filter((c) => c.enabled);

/** Served QR image URL (authenticated; content-hash name, immutable). */
export const paymentQrSrc = (file: string | null | undefined) =>
  file ? `/api/settings/payment-qr/${file}` : null;
