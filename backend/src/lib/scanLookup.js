// Scanner code → product lookup, shared by the mobile-scanner channel.
// Replicates GET /api/products/scan/:code (routes/products.js) exactly, in
// the same precedence order:
//   1. product barcode
//   2. product SKU
//   3. per-variant barcode (pins the variant)
//   4. NFS code / QR payload carrying an NFS code or product reference
//      (lib/posSearch parseScanPayload)
// Returns { product, variant?, variantId?, variantLabel? } or null.
const { parseScanPayload } = require('./posSearch');
const { variantLabel } = require('./variants');
const { normalizeUnitCode } = require('./unitCodes');

const INCLUDE = { variants: { orderBy: { id: 'asc' } } };

// `prismaClient` is injectable for tests; the real client is required
// lazily so unit tests that inject a stub never open the shop database.
async function lookupScanCode(rawCode, prismaClient) {
  const code = String(rawCode ?? '').trim();
  // 512: QR payloads (JSON / URL) are longer than a plain barcode.
  if (!code || code.length > 512) return null;
  const prisma = prismaClient || require('./prisma');

  // Unique per-piece QR first: it pins product + variant + exact unit.
  if (prisma.unitCode?.findUnique) {
    const unit = await prisma.unitCode.findUnique({
      where: { code: normalizeUnitCode(code) },
      include: { product: { include: INCLUDE }, variant: true },
    });
    if (unit) {
      if (unit.status === 'SOLD') return { error: `Unit QR ${unit.code} is already sold`, unitCode: unit.code, unitStatus: unit.status };
      if (unit.status === 'DAMAGED') return { error: `Unit QR ${unit.code} is damaged and cannot be sold`, unitCode: unit.code, unitStatus: unit.status };
      return {
        product: unit.product,
        variant: unit.variant || undefined,
        variantId: unit.variantId ?? undefined,
        variantLabel: unit.variant ? variantLabel(unit.variant) : undefined,
        unitCode: unit.code,
        unitStatus: unit.status,
      };
    }
  }
  let product = await prisma.product.findUnique({ where: { barcode: code }, include: INCLUDE });
  if (!product) product = await prisma.product.findUnique({ where: { sku: code }, include: INCLUDE });
  if (product) return { product };

  const variant = await prisma.productVariant.findUnique({
    where: { barcode: code },
    include: { product: { include: INCLUDE } },
  });
  if (variant) {
    const { product: variantProduct, ...variantRow } = variant;
    return {
      product: variantProduct,
      variant: variantRow,
      variantId: variant.id,
      variantLabel: variantLabel(variant),
    };
  }

  const ref = parseScanPayload(code);
  if (ref.nfsCode) product = await prisma.product.findUnique({ where: { nfsCode: ref.nfsCode }, include: INCLUDE });
  if (!product && ref.productId) {
    product = await prisma.product.findUnique({ where: { id: ref.productId }, include: INCLUDE });
  }
  if (product) return { product };

  return null;
}

// The only product shape a paired phone / POS scan event ever carries.
// Deliberately minimal: no purchasePrice (margin data), no nfsCode
// (admin-only code — a paired phone must not learn it by scanning a
// barcode), no tax/discount internals. A pinned variant overrides price
// and stock, and contributes
// size/color; variantId/variantLabel let the POS add the exact variant.
function minimalProduct(product, variant) {
  if (!product) return null;
  const v = variant || null;
  return {
    id: product.id,
    name: product.name,
    sku: product.sku ?? null,
    barcode: product.barcode ?? null,
    size: v?.size ?? null,
    color: v?.color ?? null,
    price: v?.sellingPrice ?? product.sellingPrice,
    stock: v ? v.stock : product.stock,
    imageFile: product.imageFile ?? null,
    variantId: v?.id ?? null,
    variantLabel: v ? variantLabel(v) : null,
  };
}

module.exports = { lookupScanCode, minimalProduct };
