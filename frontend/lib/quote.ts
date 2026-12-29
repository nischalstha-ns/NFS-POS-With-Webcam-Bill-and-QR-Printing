import type { CartItem, Product, ProductVariant, ShopSettings } from "./types";
import { round2 } from "./format.ts";

// A product's standing per-product discount (set in Inventory) is applied
// before anything else — this is the price actually charged for one unit.
// Mirrors backend/src/lib/pricing.js's `effectivePrice` exactly.
export function effectivePrice(product: Product, variant?: ProductVariant | null): number {
  const base = variant?.sellingPrice != null ? variant.sellingPrice : product.sellingPrice;
  const { discountType, discountValue } = product;
  if (!discountType || !discountValue) return base;
  if (discountType === "percent") {
    const pct = Math.min(100, Math.max(0, discountValue));
    return round2(base * (1 - pct / 100));
  }
  const amt = Math.min(base, Math.max(0, discountValue));
  return round2(base - amt);
}

/**
 * Manual per-line discount for one cart line, applied after the standing
 * product discount and before the cart discount. `lineBase` is the line
 * total after the standing discount (effectivePrice × quantity).
 * "percent" = % of the line total; "amount" = money off the line total
 * (not per unit). Always clamped to [0, lineBase].
 */
export function manualItemDiscount(
  lineBase: number,
  discountType: "percent" | "amount" | null | undefined,
  discountValue: number | null | undefined
): number {
  if (!discountType || !discountValue || !(lineBase > 0)) return 0;
  const value = Math.max(0, discountValue);
  if (discountType === "percent") {
    return round2(lineBase * (Math.min(100, value) / 100));
  }
  return round2(Math.min(value, lineBase));
}

export interface QuoteInput {
  cart: CartItem[];
  discountType: "percent" | "amount" | null;
  discountValue: number;
  pointsRedeemed: number;
  settings: ShopSettings | undefined;
}

export interface Quote {
  subtotal: number;
  /** Manual discount total = itemDiscountAmount + cartDiscountAmount. */
  discountAmount: number;
  /** Sum of per-line manual discounts. */
  itemDiscountAmount: number;
  /** Cart-level manual discount (computed after item discounts). */
  cartDiscountAmount: number;
  taxAmount: number;
  loyaltyDiscount: number;
  total: number;
  pointsEarned: number;
}

// Client-side preview of the sale totals. Mirrors the backend pricing engine
// (backend/src/lib/pricing.js) so the cashier sees accurate numbers before
// checkout — the server always recomputes authoritatively on submit.
//
// Discount order (audit 30): standing product discount → per-line manual
// item discount → cart discount (prorated over lines for tax) → loyalty.
// `discountAmount` is the manual total (item + cart); the permission cap
// applies to that sum. With no item discounts every figure is identical to
// the pre-item-discount engine.
//
// `sellingPrice` is the MRP — legally GST-inclusive in India, not a
// pre-tax price GST gets added to — so GST is backed OUT of the inclusive
// total for the on-screen breakup, never added on top of it.
export function quoteSale({ cart, discountType, discountValue, pointsRedeemed, settings }: QuoteInput): Quote {
  const gstEnabled = !!settings?.gstEnabled;
  const vatRegistered = !!settings?.vatRegistered; // Nepal VAT 13% inside MRP, backed out (mirrors pricing.js)
  // Nepal PAN-only (valid 9-digit PAN, not VAT): no tax charged even if
  // gstEnabled was left on — mirrors pricing.js / billingMode().
  const panOnly = !vatRegistered && !settings?.vfEnabled && /^[0-9]{9}$/.test(String(settings?.panNumber ?? "").trim());
  const effectivePrices = cart.map((c) => effectivePrice(c.product, c.variant));
  const bases = cart.map((c, i) => round2(effectivePrices[i] * c.quantity));
  const subtotal = round2(bases.reduce((a, b) => a + b, 0));

  const itemDiscounts = cart.map((c, i) => manualItemDiscount(bases[i], c.discountType, c.discountValue));
  const itemDiscountAmount = round2(itemDiscounts.reduce((a, b) => a + b, 0));
  const netBases = bases.map((b, i) => round2(b - itemDiscounts[i]));
  const afterItemDiscounts = round2(subtotal - itemDiscountAmount);

  let cartDiscountAmount = 0;
  if (discountType === "percent") {
    cartDiscountAmount = round2(afterItemDiscounts * (Math.min(discountValue, 100) / 100));
  } else if (discountType === "amount") {
    cartDiscountAmount = round2(Math.min(discountValue, afterItemDiscounts));
  }
  cartDiscountAmount = Math.max(0, Math.min(cartDiscountAmount, afterItemDiscounts));
  const discountAmount = round2(itemDiscountAmount + cartDiscountAmount);

  // Mirror backend pricing.js: prorated line bases are reconciled so they
  // sum to subtotal - discountAmount (rounding residue on the largest line).
  const discountedBases = cart.map((c, i) => {
    const share = afterItemDiscounts > 0 ? netBases[i] / afterItemDiscounts : 0;
    return round2(netBases[i] - cartDiscountAmount * share); // still inclusive
  });
  if (discountedBases.length > 0) {
    const residue = round2(subtotal - discountAmount - discountedBases.reduce((a, b) => a + b, 0));
    if (residue !== 0) {
      let idx = 0;
      for (let i = 1; i < discountedBases.length; i++) if (netBases[i] > netBases[idx]) idx = i;
      const adjusted = round2(discountedBases[idx] + residue);
      if (adjusted >= 0 && adjusted <= bases[idx]) discountedBases[idx] = adjusted;
    }
  }
  let taxAmount = 0;
  cart.forEach((c, i) => {
    const discountedBase = discountedBases[i];
    const rate = vatRegistered ? (c.product.taxRate > 0 ? c.product.taxRate : 13) : gstEnabled && !panOnly ? c.product.taxRate || 0 : 0;
    const lineTax = rate > 0 ? round2(discountedBase - discountedBase / (1 + rate / 100)) : 0;
    taxAmount = round2(taxAmount + lineTax);
  });

  const loyaltyEnabled = !!settings?.loyaltyEnabled;
  const pointValue = loyaltyEnabled ? settings!.pointValue || 0 : 0;
  const preLoyalty = round2(subtotal - discountAmount); // GST is already included, not added again
  let loyaltyDiscount = round2(Math.max(0, Math.floor(pointsRedeemed)) * pointValue);
  if (loyaltyDiscount > preLoyalty) loyaltyDiscount = preLoyalty;

  const total = round2(preLoyalty - loyaltyDiscount);
  const pointsPerUnit = loyaltyEnabled ? settings!.pointsPerUnit || 0 : 0;
  const pointsEarned = loyaltyEnabled ? Math.floor(total * pointsPerUnit) : 0;

  return { subtotal, discountAmount, itemDiscountAmount, cartDiscountAmount, taxAmount, loyaltyDiscount, total, pointsEarned };
}
