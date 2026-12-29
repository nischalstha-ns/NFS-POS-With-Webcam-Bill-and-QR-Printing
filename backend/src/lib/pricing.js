// Pure pricing math for a sale. Kept separate from the route so it can be
// reasoned about and unit-tested in isolation.
//
// Model:
//   - `sellingPrice` is the product's MRP. Under India's Legal Metrology
//     (Packaged Commodities) Rules, MRP is legally required to be
//     GST-INCLUSIVE — a retailer cannot charge above MRP, and GST is a
//     component of it, not an amount added on top. So the price entered on
//     a product is what the customer pays per unit; GST is backed OUT of
//     it for display/compliance (CGST/SGST breakup), never added on.
//   - A product may carry a standing discount (a markdown set on the
//     product itself, either a percent or a flat currency amount) —
//     applied first, so the line's effective MRP is already discounted
//     before anything else happens.
//   - Each line has a base = effective MRP * quantity (still tax-inclusive).
//   - A per-line manual discount (cashier-applied at POS, percent of the
//     line base or a flat amount capped at the line base) comes next.
//   - An order-level manual discount (from the POS discount field) is then
//     applied to the post-item-discount subtotal, prorated across lines by
//     their share of that subtotal. `discountAmount` is the item + cart
//     manual total (the permission cap applies to the sum).
//   - GST (CGST/SGST) shown on the receipt is backed out of each line's
//     post-discount inclusive amount using that line's own rate, purely
//     for the legally-required tax breakup — it does NOT get added to
//     reach the total, because it was never excluded from `sellingPrice`
//     in the first place.
//   - Loyalty points redeemed convert to a further cash discount at
//     settings.pointValue, capped so the total never goes below zero.
//   - Points earned accrue on the final payable amount.

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// A product's own standing discount (set in Inventory) — either a percent
// or a flat currency amount off its MRP. Shared with frontend/lib/quote.ts,
// which must compute this identically for the POS live-preview to match.
function effectivePrice(product) {
  const { discountType, discountValue } = product;
  if (!discountType || !discountValue) return product.sellingPrice;
  if (discountType === 'percent') {
    const pct = Math.min(100, Math.max(0, discountValue));
    return round2(product.sellingPrice * (1 - pct / 100));
  }
  const amt = Math.min(product.sellingPrice, Math.max(0, discountValue));
  return round2(product.sellingPrice - amt);
}

/**
 * @param {Array<{product, quantity}>} lines  product = catalog row (authoritative price/tax)
 * @param {object} opts { discountType, discountValue, pointsRedeemed, settings }
 * @returns computed invoice fields + per-line breakdown
 */
function computeSale(lines, opts) {
  const { discountType = null, discountValue = 0, pointsRedeemed = 0, settings } = opts;

  const gstEnabled = !!settings?.gstEnabled;
  // Nepal VAT-registered shop: 13% VAT is inside the MRP and backed out
  // for the tax-invoice breakup, exactly like GST above. A product with
  // its own positive taxRate keeps that rate; otherwise the standard
  // Nepal VAT rate of 13% applies.
  const vatRegistered = !!settings?.vatRegistered;
  // Nepal PAN-only shop (valid 9-digit PAN, not VAT-registered): no VAT/GST
  // is charged, even if the legacy gstEnabled toggle was left on — mirrors
  // billingMode() in nepalBilling.js. Spanish vf shops are unaffected.
  const panOnly =
    !vatRegistered && !settings?.vfEnabled && /^[0-9]{9}$/.test(String(settings?.panNumber ?? '').trim());

  const effectivePrices = lines.map((l) => effectivePrice(l.product));
  // MRP-inclusive line totals — this IS what the customer pays before any
  // manual discount, not a pre-tax figure to add GST onto.
  const bases = lines.map((l, i) => round2(effectivePrices[i] * l.quantity));
  const subtotal = round2(bases.reduce((a, b) => a + b, 0));

  // Per-line manual discount (percent of the line base, or a flat amount
  // capped at the line base). Lines without one contribute 0, so carts
  // that never use item discounts compute exactly as before.
  const itemDiscounts = lines.map((l, i) => {
    const type = l.discountType ?? l.itemDiscountType ?? null;
    const value = Math.max(0, l.discountValue ?? l.itemDiscountValue ?? 0);
    if (!type || !value) return 0;
    if (type === 'percent') return round2(bases[i] * (Math.min(value, 100) / 100));
    if (type === 'amount') return round2(Math.min(value, bases[i]));
    return 0;
  });
  const itemDiscountAmount = round2(itemDiscounts.reduce((a, b) => a + b, 0));
  const postItemBases = bases.map((base, i) => round2(base - itemDiscounts[i]));
  const postItemSubtotal = round2(postItemBases.reduce((a, b) => a + b, 0));

  // Manual order-level discount, taken off the post-item-discount
  // subtotal — this way both "% off" and a flat "amount off" mean exactly
  // what a cashier and customer expect: a discount off the ticket price,
  // not off some internal tax-exclusive figure the customer never sees.
  let cartDiscountAmount = 0;
  if (discountType === 'percent') {
    cartDiscountAmount = round2(postItemSubtotal * (Math.min(discountValue, 100) / 100));
  } else if (discountType === 'amount') {
    cartDiscountAmount = round2(Math.min(discountValue, postItemSubtotal));
  }
  cartDiscountAmount = Math.max(0, Math.min(cartDiscountAmount, postItemSubtotal));
  const discountAmount = round2(itemDiscountAmount + cartDiscountAmount);

  // Prorate the cart discount over post-item-discount bases, then back GST
  // out of each line's post-discount inclusive amount (informational —
  // it's a component, not an addition). Rounding each prorated line to
  // paise independently left sum(items.total) a paisa off the bill total in
  // ~29% of multi-line discounted carts (receipt lines didn't add up, and
  // return refunds prorate off line totals), so the rounding residue is
  // put on the largest line: line totals always sum to subtotal - discount.
  const discountedBases = lines.map((l, i) => {
    const share = postItemSubtotal > 0 ? postItemBases[i] / postItemSubtotal : 0;
    return round2(postItemBases[i] - cartDiscountAmount * share);
  });
  if (discountedBases.length > 0) {
    const residue = round2(subtotal - discountAmount - discountedBases.reduce((a, b) => a + b, 0));
    if (residue !== 0) {
      let idx = 0;
      for (let i = 1; i < discountedBases.length; i++) if (postItemBases[i] > postItemBases[idx]) idx = i;
      const adjusted = round2(discountedBases[idx] + residue);
      if (adjusted >= 0 && adjusted <= bases[idx]) discountedBases[idx] = adjusted;
    }
  }
  const items = lines.map((l, i) => {
    const base = bases[i];
    const discountedBase = discountedBases[i]; // still inclusive — the actual line charge
    const rate = vatRegistered
      ? l.product.taxRate > 0
        ? l.product.taxRate
        : 13
      : gstEnabled && !panOnly
        ? l.product.taxRate || 0
        : 0;
    const taxAmount = rate > 0 ? round2(discountedBase - discountedBase / (1 + rate / 100)) : 0;
    return {
      productId: l.product.id,
      name: l.product.name,
      unit: l.product.unit || null,
      quantity: l.quantity,
      price: effectivePrices[i],
      taxRate: rate,
      taxAmount,
      total: discountedBase, // inclusive — GST is already inside this, not added to it
    };
  });

  const taxAmount = round2(items.reduce((a, it) => a + it.taxAmount, 0));

  // Loyalty redemption
  const loyaltyEnabled = !!settings?.loyaltyEnabled;
  const pointValue = loyaltyEnabled ? settings.pointValue || 0 : 0;
  const preLoyaltyTotal = round2(subtotal - discountAmount);
  // Never burn more points than the discount needs: redeeming 100 points
  // at Rs.10/point against a Rs.100 bill used to deduct all 100 for a
  // Rs.100 discount that 10 points cover (and with pointValue 0 it deducted
  // points for no discount at all). Cap at the points that reach the total.
  const requestedPoints = loyaltyEnabled ? Math.max(0, Math.floor(pointsRedeemed)) : 0;
  const redeemPoints =
    pointValue > 0 ? Math.min(requestedPoints, Math.ceil(preLoyaltyTotal / pointValue - 1e-9)) : 0;
  let loyaltyDiscount = round2(redeemPoints * pointValue);
  if (loyaltyDiscount > preLoyaltyTotal) loyaltyDiscount = preLoyaltyTotal;

  const totalAmount = round2(preLoyaltyTotal - loyaltyDiscount);

  const pointsPerUnit = loyaltyEnabled ? settings.pointsPerUnit || 0 : 0;
  const pointsEarned = loyaltyEnabled ? Math.floor(totalAmount * pointsPerUnit) : 0;

  return {
    subtotal,
    discountType: discountType || null,
    discountValue: discountType ? discountValue : 0,
    discountAmount,
    itemDiscountAmount,
    cartDiscountAmount,
    taxAmount,
    loyaltyDiscount,
    totalAmount,
    pointsRedeemed: redeemPoints,
    pointsEarned,
    items,
  };
}

module.exports = { computeSale, round2, effectivePrice };
