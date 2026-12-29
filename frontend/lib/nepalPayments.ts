// Nepal payment methods (eSewa / FonePay / generic bank QR) — admin-configured
// in Settings > Payments. The customer pays from their own app by scanning
// the merchant QR; the cashier confirms receipt manually (no gateway API,
// never auto-confirmed). Mirrors backend/src/lib/nepalPayments.js: config
// lives as prefixed columns on ShopSettings.

import type { NepalMethod, PaymentMethod, ShopSettings, TenderMethod } from "./types";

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

/**
 * POS / payment-review shortcut per tender method:
 * F2 Cash, F3 eSewa, F4 FonePay, F5 QR, F6 Card. Nepal methods only
 * respond when the admin enabled them (disabled = no-op, see
 * tenderMethodForFKey).
 */
export const TENDER_FKEY: Record<TenderMethod, string> = {
  CASH: "F2",
  ESEWA: "F3",
  FONEPAY: "F4",
  QR: "F5",
  CARD: "F6",
};

/** Review-screen shortcut per Nepal method (derived from TENDER_FKEY). */
export const NEPAL_FKEY: Record<NepalMethod, string> = {
  ESEWA: TENDER_FKEY.ESEWA,
  FONEPAY: TENDER_FKEY.FONEPAY,
  QR: TENDER_FKEY.QR,
};

/** Tender methods POS may offer for a new sale (SPLIT is added by the UI). */
export function tenderMethodsFor(enabledNepal: readonly NepalMethod[]): TenderMethod[] {
  return ["CASH", "CARD", ...enabledNepal];
}

/** Udharo (उधारो) credit sale shortcut. F7 was free (F2-F6 are tenders). */
export const UDHARO_FKEY = "F7";

/** Shortcut per selectable payment method (SPLIT has none — arrows/click). */
export const METHOD_FKEY: Partial<Record<PaymentMethod, string>> = {
  ...TENDER_FKEY,
  UDHARO: UDHARO_FKEY,
};

/** Every F-key the POS payment handlers listen for. */
export const PAYMENT_FKEYS: readonly string[] = ["F2", "F3", "F4", "F5", "F6", UDHARO_FKEY];

/** All payment methods POS offers for a new sale, in button order. */
export function paymentMethodsFor(enabledNepal: readonly NepalMethod[]): PaymentMethod[] {
  return [...tenderMethodsFor(enabledNepal), "UDHARO", "SPLIT"];
}

/**
 * Resolve an F-key to any payment method (tenders + F7 Udharo), or
 * undefined for a no-op (unknown key / disabled Nepal method).
 */
export function paymentMethodForFKey(
  key: string,
  enabledNepal: readonly NepalMethod[]
): PaymentMethod | undefined {
  if (key === UDHARO_FKEY) return "UDHARO";
  return tenderMethodForFKey(key, enabledNepal);
}

/**
 * Resolve an F-key to a tender method, or undefined for a no-op: unknown
 * keys and Nepal methods the admin has not enabled never switch method.
 */
export function tenderMethodForFKey(
  key: string,
  enabledNepal: readonly NepalMethod[]
): TenderMethod | undefined {
  const method = (Object.keys(TENDER_FKEY) as TenderMethod[]).find((m) => TENDER_FKEY[m] === key);
  if (!method) return undefined;
  if (isNepalMethod(method) && !enabledNepal.includes(method)) return undefined;
  return method;
}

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
