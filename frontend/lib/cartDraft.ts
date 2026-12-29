// Versioned POS cart draft persisted to localStorage so a refresh / restart
// mid-bill does not lose the cart (audit 30). Pure serialize/parse/validate
// (testable without localStorage) + thin storage wrappers.
//
// The draft stores product/variant snapshots exactly as the cart holds them;
// prices/stock may be stale on restore — the server recomputes totals and
// stock authoritatively at checkout, same as for a live cart.

import type { CartItem, PaymentMethod, Product, TenderMethod } from "./types";

export const CART_DRAFT_KEY = "nfs-pos-cart-draft";
export const CART_DRAFT_VERSION = 1;
export const CART_DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/** Mirrors components/ReturnPanel's ReturnDraftLine (fields optional here so
 *  older/partial drafts still parse; extra stored fields are preserved). */
export interface DraftReturnLine {
  invoiceId?: number;
  invoiceNumber?: string;
  invoiceItemId?: number;
  productId?: number;
  name?: string;
  quantity: number;
  maxQuantity?: number;
  unitPaid?: number;
  refundAmount: number;
  unitCodes?: string[];
  condition?: "GOOD" | "DAMAGED";
}

export interface DraftSplitPayment {
  method: TenderMethod;
  amount: number;
}

export interface CartDraft {
  version: typeof CART_DRAFT_VERSION;
  savedAt: number;
  cart: CartItem[];
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  gstin: string;
  buyerPan: string;
  buyerAddress: string;
  discountType: "percent" | "amount" | null;
  discountValue: number;
  paymentMethod: PaymentMethod;
  amountPaid: string;
  /** UDHARO part paid now, as typed; empty = full udharo. */
  udharoAmountPaid: string;
  /** Tender for the udharo paid-now part. */
  udharoPaidMethod: TenderMethod;
  /** Split allocations; empty unless paymentMethod is SPLIT. */
  payments: DraftSplitPayment[];
  returnLines: DraftReturnLine[];
  pointsRedeemed: number;
  useCredit: boolean;
  refundMode: "CASH" | "CREDIT" | null;
  /** Idempotency key minted for this exact bill content, persisted so a
   *  refresh / lost response retries the SAME bill instead of billing
   *  twice with a fresh key (offline-duplicate guard). */
  checkoutKey: string | null;
  checkoutFingerprint: string | null;
  /** Bill note from sidebar Note section. */
  note: string;
}

/** What the page hands to serialize/save: cart required, rest optional. */
export type CartDraftInput = Partial<Omit<CartDraft, "version" | "savedAt" | "amountPaid">> & {
  cart: CartItem[];
  amountPaid?: string | number;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const asString = (v: unknown): string => (typeof v === "string" ? v : "");

function validCartItem(v: unknown): CartItem | null {
  if (!isRecord(v) || !isRecord(v.product)) return null;
  const p = v.product;
  if (!isFiniteNumber(p.id) || !isFiniteNumber(p.sellingPrice) || typeof p.name !== "string") return null;
  if (!isFiniteNumber(v.quantity) || v.quantity <= 0) return null;
  if (v.variant !== undefined && v.variant !== null) {
    if (!isRecord(v.variant) || !isFiniteNumber(v.variant.id)) return null;
  }
  if (v.serials !== undefined && (!Array.isArray(v.serials) || v.serials.some((s) => typeof s !== "string"))) {
    return null;
  }
  if (v.unitCodes !== undefined && (!Array.isArray(v.unitCodes) || v.unitCodes.some((s) => typeof s !== "string"))) {
    return null;
  }
  if (
    v.discountType !== undefined &&
    v.discountType !== null &&
    v.discountType !== "percent" &&
    v.discountType !== "amount"
  ) {
    return null;
  }
  if (v.discountValue !== undefined && !isFiniteNumber(v.discountValue)) return null;
  return v as unknown as CartItem;
}

const TENDER_METHODS: readonly TenderMethod[] = ["CASH", "CARD", "ESEWA", "FONEPAY", "QR"];
const isTenderMethod = (v: unknown): v is TenderMethod =>
  typeof v === "string" && (TENDER_METHODS as readonly string[]).includes(v);

function normalize(input: CartDraftInput, savedAt: number): CartDraft {
  return {
    version: CART_DRAFT_VERSION,
    savedAt,
    cart: input.cart,
    customerId: isFiniteNumber(input.customerId) ? input.customerId : null,
    customerName: asString(input.customerName),
    customerPhone: asString(input.customerPhone),
    gstin: asString(input.gstin),
    buyerPan: asString(input.buyerPan),
    buyerAddress: asString(input.buyerAddress),
    discountType:
      input.discountType === "percent" || input.discountType === "amount" ? input.discountType : null,
    discountValue: isFiniteNumber(input.discountValue) ? Math.max(0, input.discountValue) : 0,
    // Legacy drafts may carry paymentMethod "UPI": it is no longer a tender
    // method, so it migrates to CASH. Legacy UPI split allocations are
    // dropped below (the rest of the split survives).
    paymentMethod: (["CASH", "CARD", "ESEWA", "FONEPAY", "QR", "SPLIT", "UDHARO"] as const).includes(input.paymentMethod as PaymentMethod)
      ? (input.paymentMethod as PaymentMethod)
      : "CASH",
    amountPaid: input.amountPaid == null ? "" : String(input.amountPaid),
    udharoAmountPaid: input.udharoAmountPaid == null ? "" : String(input.udharoAmountPaid),
    udharoPaidMethod: isTenderMethod(input.udharoPaidMethod) ? input.udharoPaidMethod : "CASH",
    payments: Array.isArray(input.payments)
      ? input.payments.filter(
          (p) => isRecord(p) && isTenderMethod(p.method) && isFiniteNumber(p.amount) && p.amount >= 0
        )
      : [],
    returnLines: Array.isArray(input.returnLines) ? input.returnLines : [],
    pointsRedeemed: isFiniteNumber(input.pointsRedeemed)
      ? Math.max(0, Math.floor(input.pointsRedeemed))
      : 0,
    useCredit: input.useCredit === true,
    refundMode: input.refundMode === "CASH" || input.refundMode === "CREDIT" ? input.refundMode : null,
    checkoutKey: typeof input.checkoutKey === "string" && input.checkoutKey.length >= 8 ? input.checkoutKey : null,
    checkoutFingerprint: typeof input.checkoutFingerprint === "string" ? input.checkoutFingerprint : null,
    note: asString(input.note).slice(0, 500),
  };
}

/** Serialize a draft to a JSON string stamped with version + savedAt. */
export function serializeCartDraft(input: CartDraftInput, now: number = Date.now()): string {
  return JSON.stringify(normalize(input, now));
}

/**
 * Parse + validate a stored draft. Accepts the raw localStorage string or an
 * already-parsed value. Returns null — never throws — for corrupt JSON,
 * wrong version, expired (> 24h) drafts, or structurally invalid content.
 * Individual invalid cart/return/split lines are dropped; the rest survives.
 */
export function parseCartDraft(raw: unknown, now: number = Date.now()): CartDraft | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    if (!raw) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isRecord(value)) return null;
  if (value.version !== CART_DRAFT_VERSION) return null;
  if (!isFiniteNumber(value.savedAt)) return null;
  const age = now - value.savedAt;
  if (age > CART_DRAFT_TTL_MS) return null; // expired
  if (age < -CART_DRAFT_TTL_MS) return null; // implausibly future-dated
  if (!Array.isArray(value.cart)) return null;

  const cart = value.cart.map(validCartItem).filter((c): c is CartItem => c !== null);
  // A stored cart whose every line is invalid is corrupt, not an empty bill.
  if (value.cart.length > 0 && cart.length === 0) return null;

  const rawPayments = Array.isArray(value.payments) ? value.payments : [];
  const payments: DraftSplitPayment[] = rawPayments.filter(
    (p): p is DraftSplitPayment =>
      isRecord(p) && isTenderMethod(p.method) && isFiniteNumber(p.amount) && p.amount >= 0
  );
  // A legacy SPLIT whose only allocation(s) were UPI has nothing left to
  // split after migration — fall back to CASH rather than an empty split.
  const droppedOnlyUpiSplit =
    value.paymentMethod === "SPLIT" &&
    rawPayments.length > 0 &&
    payments.length === 0 &&
    rawPayments.some((p) => isRecord(p) && p.method === "UPI");
  const returnLines: DraftReturnLine[] = Array.isArray(value.returnLines)
    ? value.returnLines.filter(
        (r): r is DraftReturnLine =>
          isRecord(r) && isFiniteNumber(r.quantity) && r.quantity > 0 && isFiniteNumber(r.refundAmount)
      )
    : [];

  const draft = normalize(
    {
      cart,
      customerId: isFiniteNumber(value.customerId) ? value.customerId : null,
      customerName: asString(value.customerName),
      customerPhone: asString(value.customerPhone),
      gstin: asString(value.gstin),
      buyerPan: asString(value.buyerPan),
      buyerAddress: asString(value.buyerAddress),
      discountType:
        value.discountType === "percent" || value.discountType === "amount" ? value.discountType : null,
      discountValue: isFiniteNumber(value.discountValue) ? value.discountValue : 0,
      paymentMethod: value.paymentMethod as PaymentMethod,
      amountPaid: typeof value.amountPaid === "string" || isFiniteNumber(value.amountPaid) ? value.amountPaid : "",
      udharoAmountPaid:
        typeof value.udharoAmountPaid === "string" || isFiniteNumber(value.udharoAmountPaid)
          ? String(value.udharoAmountPaid)
          : "",
      udharoPaidMethod: isTenderMethod(value.udharoPaidMethod) ? value.udharoPaidMethod : "CASH",
      payments,
      returnLines,
      pointsRedeemed: isFiniteNumber(value.pointsRedeemed) ? value.pointsRedeemed : 0,
      useCredit: value.useCredit === true,
      refundMode: value.refundMode === "CASH" || value.refundMode === "CREDIT" ? value.refundMode : null,
      checkoutKey: typeof value.checkoutKey === "string" ? value.checkoutKey : null,
      checkoutFingerprint: typeof value.checkoutFingerprint === "string" ? value.checkoutFingerprint : null,
      note: asString(value.note),
    },
    value.savedAt
  );
  if (droppedOnlyUpiSplit) draft.paymentMethod = "CASH";
  return draft;
}

/** True when a draft holds anything worth restoring / warning about. */
export function hasDraftContent(draft: CartDraft | null | undefined): boolean {
  if (!draft) return false;
  return (
    draft.cart.length > 0 ||
    draft.returnLines.length > 0 ||
    draft.customerName.trim() !== "" ||
    draft.customerPhone.trim() !== "" ||
    draft.discountValue > 0 ||
    draft.amountPaid !== "" ||
    draft.paymentMethod === "UDHARO" ||
    draft.payments.length > 0 ||
    draft.pointsRedeemed > 0 ||
    draft.note.trim() !== ""
  );
}

// ---- localStorage wrappers (storage failures are non-fatal) ----

export function saveCartDraft(input: CartDraftInput, now: number = Date.now()): void {
  try {
    localStorage.setItem(CART_DRAFT_KEY, serializeCartDraft(input, now));
  } catch {
    // storage full/blocked — the live cart is unaffected
  }
}

export function loadCartDraft(now: number = Date.now()): CartDraft | null {
  try {
    return parseCartDraft(localStorage.getItem(CART_DRAFT_KEY), now);
  } catch {
    return null;
  }
}

export function clearCartDraft(): void {
  try {
    localStorage.removeItem(CART_DRAFT_KEY);
  } catch {
    // ignore
  }
}

export interface RevalidatedCart {
  cart: CartItem[];
  /** True when any snapshot was refreshed, clamped or dropped. */
  changed: boolean;
  removed: number;
  clamped: number;
}

/**
 * Revalidate a restored draft cart against fresh catalog rows (BUG-013):
 * prices/names/stock come from the server snapshot, quantities clamp to
 * on-hand stock (unless the shop allows negative stock), lines whose
 * product/variant no longer exists are dropped. `freshById` maps product
 * id -> fresh product, or null when the server says it is gone; an absent
 * id means "lookup failed" and the stored snapshot is kept as-is (the
 * server still recomputes authoritatively at checkout).
 */
export function revalidateCart(
  cart: CartItem[],
  freshById: ReadonlyMap<number, Product | null>,
  opts: { allowNegativeStock?: boolean } = {}
): RevalidatedCart {
  let changed = false;
  let removed = 0;
  let clamped = 0;
  const out: CartItem[] = [];
  for (const item of cart) {
    if (!freshById.has(item.product.id)) {
      out.push(item);
      continue;
    }
    const fresh = freshById.get(item.product.id);
    if (!fresh) {
      changed = true;
      removed++;
      continue;
    }
    let variant = item.variant;
    if (item.variant) {
      variant = fresh.variants?.find((v) => v.id === item.variant!.id);
      if (!variant) {
        changed = true;
        removed++;
        continue;
      }
    } else if (fresh.variants && fresh.variants.length > 0) {
      // Product gained variants since the draft: selling needs a variant
      // pick, so the stale plain line cannot be billed as-is.
      changed = true;
      removed++;
      continue;
    }
    let quantity = item.quantity;
    if (!opts.allowNegativeStock) {
      const cap = variant ? variant.stock : fresh.stock;
      if (cap <= 0) {
        changed = true;
        removed++;
        continue;
      }
      if (quantity > cap + 1e-9) {
        quantity = Math.round(cap * 1000) / 1000;
        clamped++;
        changed = true;
      }
    }
    if (
      fresh.sellingPrice !== item.product.sellingPrice ||
      fresh.name !== item.product.name ||
      (variant?.sellingPrice ?? null) !== (item.variant?.sellingPrice ?? null)
    ) {
      changed = true;
    }
    const serials =
      item.serials && item.serials.length > quantity
        ? item.serials.slice(0, Math.floor(quantity))
        : item.serials;
    const unitCodes =
      item.unitCodes && item.unitCodes.length > quantity
        ? item.unitCodes.slice(0, Math.floor(quantity))
        : item.unitCodes;
    out.push({ ...item, product: fresh, variant, quantity, ...(serials ? { serials } : {}), ...(unitCodes ? { unitCodes } : {}) });
  }
  return { cart: out, changed, removed, clamped };
}
