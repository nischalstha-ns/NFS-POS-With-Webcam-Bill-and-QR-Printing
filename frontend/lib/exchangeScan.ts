// Easy-exchange scan helpers (pure, unit-tested). The server resolves the
// scanned code (POST /returns/scan); these helpers shape its answer into
// draft return lines and guard against queueing the same piece twice.
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface ExchangeScanLine {
  invoiceItemId: number;
  productId: number;
  variantId?: number | null;
  variantLabel?: string | null;
  name: string;
  quantity: number;
  returned: number;
  returnable: number;
  unitPaid: number;
  preselectedQty: number;
  unitCodes: string[];
}

export interface ExchangeScanView {
  invoice: {
    id: number;
    invoiceNumber: string;
    createdAt: string;
    customerId?: number | null;
    customerName: string;
    customerPhone?: string | null;
    totalAmount: number;
    paymentMethod: string;
    status?: string;
  };
  lines: ExchangeScanLine[];
  validity: { days: number; ageDays: number; unlimited: boolean; expired: boolean; daysLeft: number | null };
  allReturned: boolean;
}

export interface ExchangeScanResult extends Partial<ExchangeScanView> {
  kind: "bill" | "unit" | "product";
  code: string;
  unitCode?: string;
  product?: { id: number; name: string };
  candidates?: ExchangeScanView[];
}

/** Difference between new cart total and return value (mirrors backend). */
export function exchangeDifference(newTotal: number, returnTotal: number) {
  const diff = round2((Number(newTotal) || 0) - (Number(returnTotal) || 0));
  return {
    diff,
    customerPays: diff > 0 ? diff : 0,
    refundToCustomer: diff < 0 ? -diff : 0,
    even: diff === 0,
  };
}

/** True when this unit QR is already queued in the current exchange. */
export function unitAlreadyQueued(
  drafted: Array<{ unitCodes?: string[] }>,
  unitCode: string | undefined | null
): boolean {
  if (!unitCode) return false;
  const want = unitCode.trim().toUpperCase();
  return drafted.some((d) => (d.unitCodes ?? []).some((c) => c.trim().toUpperCase() === want));
}

/** Clamp a chosen return qty to what is still returnable. */
export function clampReturnQty(qty: number, returnable: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  return Math.max(0, Math.min(qty, returnable));
}
