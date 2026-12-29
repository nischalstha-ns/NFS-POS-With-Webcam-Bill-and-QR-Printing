import { round2 } from "./format.ts";

export interface SplitPayment {
  method: string; // "CASH" | "CARD" | "ESEWA" | "FONEPAY" | "QR"
  amount: number;
}

export interface SettleInput {
  /** Sale total after discounts and tax (from quoteSale). */
  saleTotal: number;
  /** Refund value of the returns queued on this bill. */
  returnTotal: number;
  /** Store credit the customer has, and whether the cashier is spending it. */
  creditAvail: number;
  useCredit: boolean;
  /** Old due being folded into this bill (already capped at what is owed). */
  dueToClear: number;
  paymentMethod: string;
  /** Cash handed over, as typed (CASH only). */
  amountPaid: string | number;
  /**
   * Split-tender allocations. Split mode is on when this is a non-empty
   * array or paymentMethod === "SPLIT". Non-cash allocations may not exceed
   * the collect total; change comes only from cash over-tender; an
   * under-allocated split leaves a shortfall that becomes due (customer
   * required) exactly like short cash today.
   */
  payments?: SplitPayment[];
}

export interface SettleResult {
  creditUse: number;
  netBill: number;
  payable: number;
  grossRefund: number;
  tenderedCash: number;
  amountAppliedToGoods: number;
  duePaidFinal: number;
  changeDue: number;
  refundValue: number;
  collectTotal: number;
  shortNow: number;
  /** Split allocations are usable (always true outside split mode). */
  splitValid: boolean;
  /** Sum of split allocations (0 outside split mode). */
  splitTotal: number;
  /** Collect total not yet covered by applied allocations (0 when covered;
   *  outside split mode this is the whole collectTotal). */
  splitRemaining: number;
  /** UDHARO only: unpaid part that stays as the customer's due. */
  dueNow: number;
}

const SPLIT_METHODS = new Set(["CASH", "CARD", "ESEWA", "FONEPAY", "QR"]);

// Mirrors backend/src/lib/settlement.js: every source of money on the bill
// (tendered cash, and any gross refund from returns/credit) goes into one
// pool, allocated goods first, then the old due, then whatever is left is
// change or refund. Positive net bill -> the customer pays; negative -> the
// shop owes them.
export function settleBill(i: SettleInput): SettleResult {
  const creditUse = i.useCredit ? round2(Math.min(i.creditAvail, Math.max(0, i.saleTotal - i.returnTotal))) : 0;
  const netBill = round2(i.saleTotal - i.returnTotal - creditUse);
  const payable = Math.max(0, netBill);
  const grossRefund = Math.max(0, round2(-netBill));
  const collectTotal = round2(payable + i.dueToClear);

  const payments = i.payments ?? [];
  const splitMode = payments.length > 0 || i.paymentMethod === "SPLIT";

  let splitValid = true;
  let splitTotal = 0;
  let cashAlloc = 0;
  let nonCashAlloc = 0;
  if (splitMode) {
    for (const p of payments) {
      const amt = Number(p?.amount);
      if (!SPLIT_METHODS.has(p?.method) || !Number.isFinite(amt) || amt < 0) {
        splitValid = false;
        continue;
      }
      splitTotal = round2(splitTotal + amt);
      if (p.method === "CASH") cashAlloc = round2(cashAlloc + amt);
      else nonCashAlloc = round2(nonCashAlloc + amt);
    }
    // A refund bill pays money OUT - tender allocations make no sense on it
    // (the refund pool settles goods/due/refund). Flag invalid and ignore
    // the allocations entirely so they can't inflate the refund.
    if (grossRefund > 0) splitValid = false;
    // Non-cash can never produce change, so it may not exceed what is owed.
    if (nonCashAlloc > collectTotal) splitValid = false;
    // SPLIT chosen but nothing allocated while money is owed: not submittable
    // as a split (cashier must enter allocations or pick a single method).
    if (payments.length === 0 && collectTotal > 0) splitValid = false;
  }
  const appliedAlloc = Math.min(splitTotal, collectTotal);
  const splitRemaining = splitMode ? round2(Math.max(0, collectTotal - appliedAlloc)) : collectTotal;

  // Tendered cash: the cash allocation in split mode (ignored on a refund
  // bill), else the typed amount for CASH, else paid-in-full for CARD/Nepal.
  // UDHARO tenders only the optional paid-now part (capped at what is owed:
  // overpaying an udharo bill is a validation error, never change). In
  // split mode the whole allocation sum joins the pool, not just cash.
  const tenderedCash = splitMode
    ? grossRefund > 0
      ? 0
      : cashAlloc
    : i.paymentMethod === "CASH"
      ? Number(i.amountPaid) || 0
      : i.paymentMethod === "UDHARO"
        ? Math.min(Math.max(0, Number(i.amountPaid) || 0), collectTotal)
        : payable + i.dueToClear;
  const dueNow =
    i.paymentMethod === "UDHARO" && grossRefund === 0
      ? round2(Math.max(0, collectTotal - tenderedCash))
      : 0;
  const pool = round2((splitMode && grossRefund === 0 ? splitTotal : tenderedCash) + grossRefund);
  const amountAppliedToGoods = round2(Math.min(pool, payable));
  const afterGoods = round2(Math.max(0, pool - amountAppliedToGoods));
  const duePaidFinal = round2(Math.min(i.dueToClear, afterGoods));
  const leftover = round2(Math.max(0, afterGoods - duePaidFinal));
  // Change only from cash over-tender: in a valid split any leftover is by
  // construction cash excess (non-cash <= collect); an invalid split (e.g.
  // eSewa over the total) must never surface the excess as change.
  const changeDue = grossRefund > 0 || (splitMode && !splitValid) ? 0 : leftover;
  const refundValue = grossRefund > 0 ? leftover : 0;

  // UDHARO's unpaid part is intentional due (dueNow), not "short cash".
  const shortNow = splitMode
    ? grossRefund === 0
      ? splitRemaining
      : 0
    : i.paymentMethod === "CASH" && Number(i.amountPaid) > 0 && grossRefund === 0
      ? Math.max(0, round2(collectTotal - (Number(i.amountPaid) || 0)))
      : 0;

  return {
    creditUse,
    netBill,
    payable,
    grossRefund,
    tenderedCash,
    amountAppliedToGoods,
    duePaidFinal,
    changeDue,
    refundValue,
    collectTotal,
    shortNow,
    splitValid,
    splitTotal,
    splitRemaining,
    dueNow,
  };
}
