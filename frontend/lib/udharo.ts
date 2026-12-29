// Udharo (उधारो) credit-sale helpers: pure math/validation shared by the
// POS sidebar, PaymentStep, PaymentReview and tests. The backend stays
// authoritative (customer required, credit limit -> 409); these helpers
// only mirror it so the cashier sees the due + warnings before submitting.
import { round2 } from "./format.ts";

/** Shop default when a customer has no creditDueDays set (empty = 30). */
export const DEFAULT_CREDIT_DUE_DAYS = 30;

export type UdharoError = "customerRequired" | "overpaid" | "invalidAmount";

export interface UdharoInput {
  /** Amount to collect on this bill (goods + folded old due - credit). */
  collectTotal: number;
  /** Part paid now, as typed; empty/0 = full udharo. */
  amountPaid: string | number;
  hasCustomer: boolean;
  /**
   * Customer's existing due EXCLUDING any old due folded into this bill
   * (that part is already inside collectTotal, so counting it again would
   * double-count the projected balance).
   */
  existingDue?: number | null;
  /** null/undefined = unlimited, 0 = no credit allowed. */
  creditLimit?: number | null;
}

export interface UdharoState {
  paidNow: number;
  /** collectTotal - paidNow, never negative. */
  due: number;
  overpaidBy: number;
  /** existingDue + due: the customer's balance after this bill. */
  projectedDue: number;
  /** > 0 when projectedDue exceeds the credit limit (warning; server 409s). */
  overLimitBy: number;
  errors: UdharoError[];
  /** Submittable as far as the client can tell (limit is warning-only). */
  valid: boolean;
}

export function udharoState(i: UdharoInput): UdharoState {
  const errors: UdharoError[] = [];
  if (!i.hasCustomer) errors.push("customerRequired");
  const raw = typeof i.amountPaid === "string" ? i.amountPaid.trim() : i.amountPaid;
  const parsed = raw === "" ? 0 : Number(raw);
  const amountOk = Number.isFinite(parsed) && parsed >= 0;
  if (!amountOk) errors.push("invalidAmount");
  const paidNow = amountOk ? round2(parsed) : 0;
  const collect = Math.max(0, round2(i.collectTotal));
  const due = round2(Math.max(0, collect - paidNow));
  const overpaidBy = round2(Math.max(0, paidNow - collect));
  if (overpaidBy > 0.004) errors.push("overpaid");
  const projectedDue = round2(Math.max(0, i.existingDue ?? 0) + due);
  const overLimitBy =
    i.creditLimit != null ? round2(Math.max(0, projectedDue - i.creditLimit)) : 0;
  return { paidNow, due, overpaidBy, projectedDue, overLimitBy, errors, valid: errors.length === 0 };
}

/** Due date for a new udharo bill: customer's terms, else the 30-day default. */
export function udharoDueDate(
  creditDueDays: number | null | undefined,
  from: Date = new Date()
): { date: Date; days: number } {
  const days =
    creditDueDays != null && Number.isFinite(creditDueDays) && creditDueDays >= 0
      ? Math.floor(creditDueDays)
      : DEFAULT_CREDIT_DUE_DAYS;
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  return { date, days };
}

export const isUdharoMethod = (method: string): method is "UDHARO" => method === "UDHARO";

export type UdharoContinueAction = "advance" | "need-customer" | "overpaid" | "invalid-amount";

/**
 * Continue/Enter gate for Udharo (report 62): blank paid-now (full due) and
 * partial paid-now both advance when a customer is attached; a missing
 * customer blocks with a plain message + customer focus (never a silent
 * dead button), wherever Continue was pressed from.
 */
export function decideUdharoContinue(state: UdharoState): UdharoContinueAction {
  if (state.errors.includes("customerRequired")) return "need-customer";
  if (state.errors.includes("invalidAmount")) return "invalid-amount";
  if (state.errors.includes("overpaid")) return "overpaid";
  return "advance";
}
