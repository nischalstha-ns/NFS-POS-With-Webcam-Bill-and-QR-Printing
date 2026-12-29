// Customer credit (udharo) client helpers (CREDIT-001..005): limits,
// ledger with running balance, overdue list, credit report.
import { api } from "./api.ts";

export interface LedgerEvent {
  at: string;
  type: "CREDIT_PURCHASE" | "PURCHASE" | "REPAYMENT" | "REFUND" | "REFUND_TO_DUE" | "ADJUSTMENT" | "CANCELLED_BILL";
  label: string;
  reference: string | null;
  amount: number;
  delta: number;
  runningBalance: number;
  dueDate?: string | null;
  by?: string | null;
  invoiceId?: number;
}

export interface OverdueRow {
  invoiceId: number;
  invoiceNumber: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  remaining: number;
  dueDate: string;
  overdueDays: number;
  totalDue: number;
  creditLimit: number | null;
}

export interface CreditReport {
  outstanding: number;
  customersWithDue: number;
  totalOverdue: number;
  overLimitCount: number;
  period: { creditGiven: number; creditBills: number; repaid: number; repayments: number; adjustments: number };
  customers: {
    id: number; name: string; phone: string; totalDue: number;
    creditLimit: number | null; creditAvailable: number | null; overLimit: boolean;
    overdueAmount: number; nextDueDate: string | null; oldestOverdueDays: number;
  }[];
}

/** Available credit label inputs: null limit = unlimited. */
export function creditAvailable(limit: number | null | undefined, totalDue: number): number | null {
  if (limit == null) return null;
  return Math.max(0, Math.round((limit - totalDue) * 100) / 100);
}

export function isOverLimit(limit: number | null | undefined, totalDue: number): boolean {
  return limit != null && totalDue > limit + 0.004;
}

/** Parse a credit-limit input: empty = unlimited (null). */
export function parseCreditLimit(raw: string): number | null | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

export const fetchOverdue = () =>
  api.get<{ overdue: OverdueRow[]; count: number; totalOverdue: number; customersOverdue: number }>(
    "/customers/overdue"
  );

export const fetchCreditReport = () => api.get<CreditReport>("/customers/credit-report");

export const fetchLedger = (customerId: number) =>
  api.get<{
    customer: { id: number; name: string; phone: string; totalDue: number; creditLimit: number | null };
    events: LedgerEvent[];
    totalEvents: number;
    computedBalance: number;
    reconciles: boolean;
  }>(`/customers/${customerId}/ledger?limit=500`);
