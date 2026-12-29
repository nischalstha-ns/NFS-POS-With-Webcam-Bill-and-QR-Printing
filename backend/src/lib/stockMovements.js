// Stock movement history + low-stock / reorder helpers (INV-002/003/005,
// FEATURE-003). Every sellable-stock change should leave one StockMovement
// row: previous/new level, signed delta, reason, originating transaction
// (referenceType/referenceId/referenceLabel) and the acting user.

const MOVEMENT_TYPES = [
  'SALE', 'RETURN', 'PURCHASE', 'MANUAL_ADJUST', 'COUNT_ADJUST', 'DAMAGE',
  'DAMAGE_RESTORE', 'DAMAGE_WRITEOFF', 'CANCEL', 'ORDER', 'OPENING',
  'VARIANT_EDIT', 'EXTERNAL',
];

const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

// Writes one movement row inside `tx`. No-ops (returns null) when nothing
// actually changed, so callers can record unconditionally.
async function recordMovement(tx, m) {
  const quantityDelta = r3(m.quantityDelta ?? (m.newStock - m.previousStock));
  const damagedDelta = r3(m.damagedDelta || 0);
  if (quantityDelta === 0 && damagedDelta === 0) return null;
  return tx.stockMovement.create({
    data: {
      productId: m.productId ?? null,
      productName: String(m.productName || 'Product').slice(0, 200),
      variantId: m.variantId ?? null,
      variantLabel: m.variantLabel ?? null,
      type: MOVEMENT_TYPES.includes(m.type) ? m.type : 'MANUAL_ADJUST',
      quantityDelta,
      previousStock: r3(m.previousStock),
      newStock: r3(m.newStock),
      previousVariantStock: m.previousVariantStock == null ? null : r3(m.previousVariantStock),
      newVariantStock: m.newVariantStock == null ? null : r3(m.newVariantStock),
      damagedDelta,
      reason: m.reason ? String(m.reason).slice(0, 300) : null,
      referenceType: m.referenceType ?? null,
      referenceId: m.referenceId ?? null,
      referenceLabel: m.referenceLabel ? String(m.referenceLabel).slice(0, 120) : null,
      userId: m.user?.id ?? m.userId ?? null,
      userName: m.user?.name ?? m.userName ?? null,
    },
  });
}

// Effective low-stock threshold: variant override > product override >
// shop-wide ShopSettings.lowStockAlert (default 5).
function effectiveThreshold(product, settings, variant) {
  if (variant && variant.lowStockThreshold != null) return variant.lowStockThreshold;
  if (product && product.lowStockThreshold != null) return product.lowStockThreshold;
  return settings?.lowStockAlert ?? 5;
}

function isLowStock(product, settings) {
  return product.stock <= effectiveThreshold(product, settings);
}

// Low-stock rows for a product list (already loaded with variants):
// one row per product at/below its threshold, plus one per variant at/below
// its own threshold even when the product total looks healthy.
function lowStockRows(products, settings) {
  const rows = [];
  for (const p of products) {
    const threshold = effectiveThreshold(p, settings);
    if (p.stock <= threshold) {
      rows.push({
        productId: p.id, name: p.name, barcode: p.barcode, category: p.category ?? null,
        stock: p.stock, threshold, variantId: null, variantLabel: null,
        reorderPoint: p.reorderPoint ?? 0, damagedStock: p.damagedStock ?? 0,
      });
    }
    for (const v of p.variants || []) {
      const vt = effectiveThreshold(p, settings, v);
      if (v.stock <= vt) {
        const { variantLabel } = require('./variants');
        rows.push({
          productId: p.id, name: p.name, barcode: v.barcode || p.barcode, category: p.category ?? null,
          stock: v.stock, threshold: vt, variantId: v.id, variantLabel: variantLabel(v),
          reorderPoint: p.reorderPoint ?? 0, damagedStock: v.damagedStock ?? 0,
        });
      }
    }
  }
  return rows.sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
}

// Reorder suggestion from recent sales velocity: cover `coverDays` of sales
// plus the reorder point, never below the classic "back to 2x reorder point".
function reorderSuggestion({ stock, reorderPoint = 0, soldInWindow = 0, windowDays = 30, coverDays = 14 }) {
  const dailyVelocity = windowDays > 0 ? soldInWindow / windowDays : 0;
  const daysOfCover = dailyVelocity > 0 ? stock / dailyVelocity : null;
  const velocityTarget = Math.ceil(dailyVelocity * coverDays + reorderPoint);
  const classicTarget = Math.ceil(reorderPoint * 2);
  const target = Math.max(velocityTarget, classicTarget, reorderPoint > 0 ? 1 : 0);
  const suggestedQty = Math.max(0, Math.ceil(target - stock));
  const needsReorder = stock <= reorderPoint || (daysOfCover != null && daysOfCover <= coverDays);
  return {
    dailyVelocity: Math.round(dailyVelocity * 1000) / 1000,
    daysOfCover: daysOfCover == null ? null : Math.round(daysOfCover * 10) / 10,
    suggestedQty: needsReorder ? Math.max(suggestedQty, 1) : 0,
    needsReorder,
  };
}

// Physical-count discrepancy for one line (null until counted).
function countDiscrepancy(line) {
  if (line.countedStock == null) return null;
  return r3(line.countedStock - line.expectedStock);
}

module.exports = {
  MOVEMENT_TYPES, recordMovement, effectiveThreshold, isLowStock,
  lowStockRows, reorderSuggestion, countDiscrepancy, r3,
};
