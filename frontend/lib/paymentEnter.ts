import { round2 } from "./format.ts";

// Cash "customer gave" Enter decision (audit 57).
//
// Nischal's flow: the cashier should not have to type a number when the
// customer paid the exact bill. Enter with the amount field empty (or 0)
// means "full paid": fill the field with the grand total and advance to
// Confirm in the SAME Enter press, so the review page never shows a
// missing-number error / "—" for the amount received.
//
// A typed amount is respected: exact advances with change 0, overpay
// advances with change, and underpay does NOT advance — the cashier is
// told the shortfall and can either correct the amount or switch to
// Udharo (customer required) instead of the shortfall silently becoming
// due or being treated as full paid.

export type CashEnterDecision =
  /** Empty/0 amount: fill with the full total, then advance. */
  | { action: "full-paid"; amountPaid: string; changeDue: 0 }
  /** Typed amount covers the total: advance as typed. */
  | { action: "advance"; amountPaid: string; changeDue: number }
  /** Typed amount is short: stay on the payment step, show shortfall. */
  | { action: "short"; amountPaid: string; shortBy: number }
  /** Nothing to collect (refund / zero total): advance untouched. */
  | { action: "advance-untouched"; amountPaid: string; changeDue: 0 };

export interface CashEnterInput {
  /** "Customer gave" field as typed, in the tender currency. */
  amountPaid: string;
  /** Grand total to collect, in shop currency. */
  collectTotal: number;
  /**
   * Shop-currency units per 1 tender-currency unit when the customer pays
   * in a foreign currency; omit/0/1 for plain shop-currency cash.
   */
  fxRate?: number;
}

/** Full-paid amount string for the field (tender currency). */
export function fullPaidAmount(collectTotal: number, fxRate?: number): string {
  const total = Math.max(0, round2(collectTotal));
  return String(fxRate && fxRate > 0 ? round2(total / fxRate) : total);
}

export function decideCashEnter(input: CashEnterInput): CashEnterDecision {
  const collectTotal = round2(input.collectTotal);
  if (!(collectTotal > 0)) {
    return { action: "advance-untouched", amountPaid: input.amountPaid, changeDue: 0 };
  }
  const typed = Number(input.amountPaid);
  // Empty, 0, or unparseable ("." while typing) = customer paid in full.
  if (!Number.isFinite(typed) || typed <= 0) {
    return {
      action: "full-paid",
      amountPaid: fullPaidAmount(collectTotal, input.fxRate),
      changeDue: 0,
    };
  }
  const tendered = round2(input.fxRate && input.fxRate > 0 ? typed * input.fxRate : typed);
  if (tendered + 1e-9 < collectTotal) {
    return {
      action: "short",
      amountPaid: input.amountPaid,
      shortBy: round2(collectTotal - tendered),
    };
  }
  return {
    action: "advance",
    amountPaid: input.amountPaid,
    changeDue: round2(Math.max(0, tendered - collectTotal)),
  };
}
