// Phase A (report 48): "Advanced features" gate + small pure helpers shared
// by Settings, POS, Reports and Customers.
//
// The shop is a single fancy store in Nepal; upstream heritage (Spain
// Verifactu, Indian IFSC/PIN masters, Woo/Shopify, API keys/MCP,
// announcements, e-mail reports, Spanish picker, card-terminal widget) is
// hidden behind one admin switch, default OFF. Nothing is deleted: turning
// the switch on brings every section back exactly as before.
//
// Backend contract: GET /settings includes `advancedFeaturesEnabled`
// (bool, default false) and `exchangeValidityDays` (number, default 7,
// 0 = unlimited); PUT /settings (admin) updates them. Until the fields
// exist in lib/types.ts ShopSettings, they are read through the extended
// type below so this slice compiles against either shape.
import type { LanguageOption, TranslationKey } from "./i18n";
import type { ShopSettings } from "./types";

export type ShopSettingsPhaseA = ShopSettings & {
  advancedFeaturesEnabled?: boolean | null;
  exchangeValidityDays?: number | null;
};

export type SettingsPatchPhaseA = Partial<ShopSettings> & {
  advancedFeaturesEnabled?: boolean;
  exchangeValidityDays?: number;
};

/** Advanced is opt-in: missing/null (old backend, still loading) = OFF. */
export function advancedEnabled(
  settings: Partial<ShopSettingsPhaseA> | null | undefined
): boolean {
  return settings?.advancedFeaturesEnabled === true;
}

/** Exchange window in days; 0 = unlimited. Missing/invalid = default 7. */
export function exchangeValidityDaysOf(
  settings: Partial<ShopSettingsPhaseA> | null | undefined
): number {
  const v = settings?.exchangeValidityDays;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return 7;
  return Math.floor(v);
}

// ---------------------------------------------------------------------------
// i18n for keys the integrator has not added to locales yet.
// translate() falls back to the key itself when a key is missing, and the
// TranslationKey type only contains keys already in en.ts. tx() calls t()
// with the new key (cast, so it compiles) and, while the locale entry is
// still missing, shows the English fallback with {param} substitution.
// Once the integrator adds the key to en/es/ne, t() returns the real
// translation and the fallback is never used.
// ---------------------------------------------------------------------------
export type TranslateFn = (
  key: TranslationKey,
  params?: Record<string, string | number>
) => string;

export function tx(
  t: TranslateFn,
  key: string,
  fallback: string,
  params?: Record<string, string | number>
): string {
  const value = t(key as TranslationKey, params);
  if (value !== key) return value;
  if (!params) return fallback;
  return fallback.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match
  );
}

// ---------------------------------------------------------------------------
// Settings tabs hidden while Advanced is OFF. Tab ids are the stable ids
// used by Settings page deep links (?tab=...), not translated labels.
// "Online stores" holds WooCommerce/Shopify + announcements; "Integrations"
// holds API keys/MCP; "Reference Data" holds IFSC/PIN/tax masters.
// Branches, Backend, Staff and Warranty-related settings are unchanged.
// ---------------------------------------------------------------------------
export const ADVANCED_SETTINGS_TABS = [
  "VERI*FACTU",
  "Reference Data",
  "Online stores",
  "Integrations",
  "E-mail reports",
] as const;

export function isAdvancedSettingsTab(tab: string): boolean {
  return (ADVANCED_SETTINGS_TABS as readonly string[]).includes(tab);
}

export function visibleSettingsTabs<T extends string>(
  tabs: readonly T[],
  advanced: boolean,
  verifactuOk: boolean
): T[] {
  return tabs.filter((tab) => {
    if (tab === "VERI*FACTU" && !verifactuOk) return false;
    if (!advanced && isAdvancedSettingsTab(tab)) return false;
    return true;
  });
}

/**
 * Resolve a requested settings tab (deep link or current selection) against
 * the visible set. A hidden/unknown tab falls back to the first visible tab
 * and reports `redirected` so the page can show a notice instead of a blank
 * panel.
 */
export function resolveSettingsTab<T extends string>(
  wanted: string | null | undefined,
  visible: readonly T[]
): { tab: T; redirected: boolean } {
  if (wanted && (visible as readonly string[]).includes(wanted)) {
    return { tab: wanted as T, redirected: false };
  }
  return { tab: visible[0], redirected: Boolean(wanted) };
}

/** Spanish stays in the locale files; it only leaves the picker. */
export function visibleLanguageOptions(
  options: readonly LanguageOption[],
  advanced: boolean
): LanguageOption[] {
  return advanced ? [...options] : options.filter((o) => o.code !== "es");
}

/**
 * POS card-terminal widget. It only ever rendered when a terminal provider
 * was configured (terminalProvider stripe/square); Phase A additionally
 * requires Advanced ON, so a half-configured terminal never clutters the
 * till. Flip the `advanced` term here if a real terminal must stay visible
 * with Advanced OFF.
 */
export function showTerminalWidget(opts: {
  advanced: boolean;
  terminalProvider: string | null | undefined;
  amount: number;
}): boolean {
  return (
    opts.advanced &&
    Boolean(opts.terminalProvider) &&
    opts.terminalProvider !== "none" &&
    opts.amount > 0
  );
}

// ---------------------------------------------------------------------------
// Dead-stock report (GET /api/reports/dead-stock?days=60|90)
// ---------------------------------------------------------------------------
export interface DeadStockItem {
  productId: number;
  name: string;
  nfsCode: string | null;
  size: string | null;
  color: string | null;
  stock: number;
  costValue: number;
  lastSaleAt: string | null;
  daysSinceSale: number | null;
  suggestedDiscountPct: number;
}

export interface DeadStockReport {
  items: DeadStockItem[];
  totalValue: number;
}

export function deadStockTotal(items: readonly DeadStockItem[]): number {
  return items.reduce((sum, i) => sum + (Number.isFinite(i.costValue) ? i.costValue : 0), 0);
}

// Same formula-defusing rule as backend lib/format.js csvCell: a text
// cell that (past leading whitespace) starts with = + - @ gets a leading
// ' so Excel/Sheets display it instead of evaluating it. Plain numbers
// and numeric strings (phone numbers) are left alone.
const csvCell = (v: string | number | null | undefined): string => {
  let s = v == null ? "" : String(v);
  const probe = s.replace(/^[\s\u0000-\u001f]+/, "");
  if (typeof v === "string" && /^[=+\-@]/.test(probe) && !/^[+-]?[\d\s().,-]+$/.test(probe)) s = `'${s}`;
  else if (typeof v === "string" && /^[\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export interface DeadStockCsvLabels {
  name: string;
  nfsCode: string;
  size: string;
  color: string;
  stock: string;
  costValue: string;
  lastSaleAt: string;
  daysSinceSale: string;
  suggestedDiscountPct: string;
  total: string;
}

export const DEAD_STOCK_CSV_LABELS_EN: DeadStockCsvLabels = {
  name: "Product",
  nfsCode: "NFS code",
  size: "Size",
  color: "Color",
  stock: "Stock",
  costValue: "Value locked",
  lastSaleAt: "Last sold",
  daysSinceSale: "Days since sale",
  suggestedDiscountPct: "Suggested discount %",
  total: "TOTAL",
};

export function deadStockCsv(
  items: readonly DeadStockItem[],
  labels: DeadStockCsvLabels = DEAD_STOCK_CSV_LABELS_EN
): string {
  const lines = [
    [
      labels.name,
      labels.nfsCode,
      labels.size,
      labels.color,
      labels.stock,
      labels.costValue,
      labels.lastSaleAt,
      labels.daysSinceSale,
      labels.suggestedDiscountPct,
    ]
      .map(csvCell)
      .join(","),
    ...items.map((i) =>
      [
        i.name,
        i.nfsCode ?? "",
        i.size ?? "",
        i.color ?? "",
        i.stock,
        i.costValue.toFixed(2),
        i.lastSaleAt ? i.lastSaleAt.slice(0, 10) : "",
        i.daysSinceSale ?? "",
        i.suggestedDiscountPct,
      ]
        .map(csvCell)
        .join(",")
    ),
    [labels.total, "", "", "", "", deadStockTotal(items).toFixed(2), "", "", ""]
      .map(csvCell)
      .join(","),
  ];
  return lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------
// Customer edit + history
// PATCH /api/customers/:id {name, phone, address}
// GET /api/customers/:id/history -> {invoices, duePayments, returns}
// ---------------------------------------------------------------------------
export interface CustomerEditInput {
  name: string;
  phone: string;
  address: string;
}

export type CustomerEditError = "nameRequired" | "phoneRequired" | "phoneInvalid" | "addressTooLong";

export function validateCustomerEdit(
  input: CustomerEditInput
): Partial<Record<keyof CustomerEditInput, CustomerEditError>> {
  const errors: Partial<Record<keyof CustomerEditInput, CustomerEditError>> = {};
  if (!input.name.trim()) errors.name = "nameRequired";
  const phone = input.phone.trim();
  if (!phone) errors.phone = "phoneRequired";
  else if (!/^[+\d][\d\s-]{5,}$/.test(phone)) errors.phone = "phoneInvalid";
  if (input.address.trim().length > 300) errors.address = "addressTooLong";
  return errors;
}

export interface CustomerHistoryInvoice {
  id: number | string;
  label: string;
  date: string | null;
  total: number;
  due: number;
}
export interface CustomerHistoryPayment {
  id: number | string;
  date: string | null;
  amount: number;
  method: string | null;
}
export interface CustomerHistoryReturn {
  id: number | string;
  label: string;
  date: string | null;
  amount: number;
  reason: string | null;
}
export interface CustomerHistory {
  invoices: CustomerHistoryInvoice[];
  duePayments: CustomerHistoryPayment[];
  returns: CustomerHistoryReturn[];
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (...vals: unknown[]): number => {
  for (const v of vals) {
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
    if (Number.isFinite(n)) return n;
  }
  return 0;
};
const str = (...vals: unknown[]): string | null => {
  for (const v of vals) if (typeof v === "string" && v.trim()) return v;
  return null;
};

/**
 * Defensive normalisation of the history payload: the backend slice is
 * being built in parallel, so accept the contract field names plus the
 * obvious aliases instead of rendering blanks if a name differs.
 */
export function normalizeCustomerHistory(raw: unknown): CustomerHistory {
  const root = asRecord(raw);
  return {
    invoices: asArray(root.invoices).map((v, i) => {
      const r = asRecord(v);
      const id = (r.id ?? r.invoiceId ?? i) as number | string;
      return {
        id,
        label: str(r.invoiceNumber, r.number, r.label) ?? `#${id}`,
        date: str(r.createdAt, r.date, r.issuedAt),
        total: num(r.total, r.grandTotal, r.amount, r.netTotal),
        due: num(r.due, r.dueAmount, r.balance, r.amountDue, r.remainingDue),
      };
    }),
    duePayments: asArray(root.duePayments ?? root.payments).map((v, i) => {
      const r = asRecord(v);
      return {
        id: (r.id ?? i) as number | string,
        date: str(r.createdAt, r.date, r.paidAt),
        amount: num(r.amount, r.total),
        method: str(r.method, r.paymentMethod, r.mode),
      };
    }),
    returns: asArray(root.returns).map((v, i) => {
      const r = asRecord(v);
      const id = (r.id ?? r.returnId ?? i) as number | string;
      return {
        id,
        label: str(r.invoiceNumber, r.number, r.label) ?? `#${id}`,
        date: str(r.createdAt, r.date),
        amount: num(r.amount, r.total, r.refundAmount, r.creditAmount),
        reason: str(r.reason, r.note),
      };
    }),
  };
}

// Backend dead-stock shape (stockValue/lastSaleDate/daysIdle/
// totalStockValue/variantLabel) -> UI shape above.
export function normalizeDeadStock(raw: unknown): DeadStockReport {
  const r = (raw ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(r.items) ? (r.items as Record<string, unknown>[]) : [];
  const items: DeadStockItem[] = rows.map((i) => {
    const variant = typeof i.variantLabel === "string" && i.variantLabel ? ` (${i.variantLabel})` : "";
    const sizeColor = variant ? variant.slice(2, -1).split(/\s*\/\s*/) : [];
    return {
      productId: Number(i.productId ?? 0),
      name: `${String(i.name ?? "")}${variant}`,
      nfsCode: i.nfsCode != null ? String(i.nfsCode) : null,
      size: i.size != null ? String(i.size) : sizeColor[0] ?? null,
      color: i.color != null ? String(i.color) : sizeColor[1] ?? null,
      stock: Number(i.stock ?? 0),
      costValue: Number(i.costValue ?? i.stockValue ?? 0),
      lastSaleAt: i.lastSaleAt != null ? String(i.lastSaleAt) : i.lastSaleDate != null ? String(i.lastSaleDate) : null,
      daysSinceSale: i.daysSinceSale != null ? Number(i.daysSinceSale) : i.daysIdle != null ? Number(i.daysIdle) : null,
      suggestedDiscountPct: Number(i.suggestedDiscountPct ?? 0),
    };
  });
  return { items, totalValue: Number(r.totalValue ?? r.totalStockValue ?? deadStockTotal(items)) };
}
