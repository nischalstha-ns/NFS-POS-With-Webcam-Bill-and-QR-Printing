// Fast Bulk Product Entry (fancy-store clothing): hundreds of items in hand,
// no barcode/QR on them, entered in one grid and saved in one batch.
//
// Rows sharing name+category+supplier+purchase price AND carrying a size or
// color become ONE product with size/color variants (the size/color matrix);
// rows without size/color are plain products. Every created product gets a
// permanent sequential NFS code and a generated internal EAN-13 barcode when
// the row has none, so labels can be printed immediately from Codes.
//
// Partial failure contract: invalid rows are reported per row and excluded;
// every valid row commits in ONE transaction. Nothing is silently dropped.
// A client batchKey makes a retried save idempotent (stored result replayed).
const prisma = require('./prisma');
const { allocateNfsCode } = require('./nfs');
const { internalEan13 } = require('./bulkImport');
const { httpError } = require('./http');
const { generateForStockIncrease } = require('./unitCodes');

const MAX_ROWS = 1000;
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const numOrNull = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

// Validate + normalize raw grid rows. Returns { valid, errors } where errors
// carry the 1-based grid row number so the UI can highlight them.
function validateBulkRows(rawRows) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) throw httpError('rows must be a non-empty list', 400);
  if (rawRows.length > MAX_ROWS) throw httpError(`Too many rows (max ${MAX_ROWS} per batch) — split the batch`, 413);
  const valid = [];
  const errors = [];
  const seenVariant = new Set();
  rawRows.forEach((raw, i) => {
    const row = i + 1;
    const r = {
      row,
      name: clean(raw?.name, 200),
      category: clean(raw?.category, 80) || null,
      supplier: clean(raw?.supplier, 120) || null,
      size: clean(raw?.size, 40) || null,
      color: clean(raw?.color, 60) || null,
      barcode: clean(raw?.barcode, 64) || null,
      purchasePrice: numOrNull(raw?.purchasePrice) ?? 0,
      sellingPrice: numOrNull(raw?.sellingPrice),
      stock: numOrNull(raw?.stock) ?? 0,
    };
    if (!r.name && !r.sellingPrice && !r.size && !r.color) return; // blank grid row
    if (!r.name) return errors.push({ row, error: 'Product name is required' });
    if (r.sellingPrice == null || Number.isNaN(r.sellingPrice) || r.sellingPrice < 0)
      return errors.push({ row, error: 'Selling price / MRP is required (0 or more)' });
    if (Number.isNaN(r.purchasePrice) || r.purchasePrice < 0)
      return errors.push({ row, error: 'Purchase price must be 0 or more' });
    if (Number.isNaN(r.stock) || r.stock < 0 || r.stock > 1_000_000)
      return errors.push({ row, error: 'Stock quantity must be between 0 and 1,000,000' });
    if (r.size || r.color) {
      const key = [r.name, r.category || '', r.supplier || '', r.purchasePrice, r.size || '', r.color || '']
        .join('|')
        .toLowerCase();
      if (seenVariant.has(key))
        return errors.push({ row, error: `Duplicate size/color "${[r.size, r.color].filter(Boolean).join(' / ')}" for "${r.name}" in this batch` });
      seenVariant.add(key);
    }
    valid.push(r);
  });
  return { valid, errors };
}

// Group validated rows into products: size/color rows of the same item merge
// into one product with variants; plain rows stay one product each.
function groupBulkRows(valid) {
  const groups = [];
  const byKey = new Map();
  for (const r of valid) {
    if (r.size || r.color) {
      const key = [r.name, r.category || '', r.supplier || '', r.purchasePrice].join('|').toLowerCase();
      if (!byKey.has(key)) {
        const g = { rows: [], variants: true };
        byKey.set(key, g);
        groups.push(g);
      }
      byKey.get(key).rows.push(r);
    } else {
      groups.push({ rows: [r], variants: false });
    }
  }
  return groups;
}

async function bulkCreateProducts(rawRows, { batchKey } = {}) {
  const { valid, errors } = validateBulkRows(rawRows);
  if (valid.length === 0) {
    return { created: 0, products: [], errors, warnings: [], nfsRange: null, replayed: false };
  }
  const key = typeof batchKey === 'string' && batchKey.trim() ? batchKey.trim().slice(0, 80) : null;
  if (key) {
    const prior = await prisma.bulkBatch.findUnique({ where: { batchKey: key } });
    if (prior) return { ...JSON.parse(prior.resultJson), replayed: true };
  }
  const groups = groupBulkRows(valid);
  const [existingNames, barcodeRows, suppliers] = await Promise.all([
    prisma.product.findMany({ select: { name: true } }),
    prisma.product.findMany({ select: { barcode: true } }),
    prisma.supplier.findMany({ select: { id: true, name: true } }),
  ]);
  const nameSet = new Set(existingNames.map((p) => p.name.trim().toLowerCase()));
  const takenBarcodes = new Set(barcodeRows.map((p) => p.barcode));
  const supplierId = new Map(suppliers.map((s) => [s.name.trim().toLowerCase(), s.id]));
  const warnings = [];
  for (const g of groups) {
    const first = g.rows[0];
    if (nameSet.has(first.name.toLowerCase()))
      warnings.push({ row: first.row, warning: `A product named "${first.name}" already exists — a new one was created` });
    if (first.barcode && takenBarcodes.has(first.barcode))
      errors.push({ row: first.row, error: `Barcode ${first.barcode} already exists` });
  }
  const badRows = new Set(errors.map((e) => e.row));
  const toCreate = groups.filter((g) => !badRows.has(g.rows[0].row));
  if (toCreate.length === 0) return { created: 0, products: [], errors, warnings, nfsRange: null, replayed: false };

  const result = await prisma.$transaction(
    async (tx) => {
      const created = [];
      for (const g of toCreate) {
        const first = g.rows[0];
        let sid = null;
        if (first.supplier) {
          const sKey = first.supplier.toLowerCase();
          if (!supplierId.has(sKey)) {
            const s = await tx.supplier.create({ data: { name: first.supplier } });
            supplierId.set(sKey, s.id);
          }
          sid = supplierId.get(sKey);
        }
        const barcode = first.barcode || internalEan13(takenBarcodes);
        takenBarcodes.add(barcode);
        const nfsCode = await allocateNfsCode(tx);
        const stock = g.rows.reduce((sum, r) => sum + r.stock, 0);
        const product = await tx.product.create({
          data: {
            barcode,
            nfsCode,
            name: first.name,
            category: first.category,
            unit: 'PCS',
            purchasePrice: first.purchasePrice,
            sellingPrice: first.sellingPrice,
            stock,
            supplierId: sid,
            ...(g.variants
              ? {
                  variants: {
                    create: g.rows.map((r) => ({
                      size: r.size,
                      color: r.color,
                      stock: r.stock,
                      sellingPrice: r.sellingPrice !== first.sellingPrice ? r.sellingPrice : null,
                    })),
                  },
                }
              : {}),
          },
          include: { variants: { orderBy: { id: 'asc' } } },
        });
        if (g.variants) {
          for (const v of product.variants) {
            await generateForStockIncrease(tx, { product, variantId: v.id, addedQty: v.stock });
          }
        } else if (product.stock > 0) {
          await generateForStockIncrease(tx, { product, addedQty: product.stock });
        }
        created.push({
          id: product.id,
          name: product.name,
          nfsCode: product.nfsCode,
          barcode: product.barcode,
          stock: product.stock,
          variants: product.variants.map((v) => ({ id: v.id, size: v.size, color: v.color, stock: v.stock })),
          rows: g.rows.map((r) => r.row),
        });
      }
      const out = {
        created: created.length,
        products: created,
        errors,
        warnings,
        nfsRange: created.length ? { from: created[0].nfsCode, to: created[created.length - 1].nfsCode } : null,
        replayed: false,
      };
      if (key) await tx.bulkBatch.create({ data: { batchKey: key, resultJson: JSON.stringify(out) } });
      return out;
    },
    { timeout: 120000, maxWait: 10000 }
  );
  return result;
}

module.exports = { bulkCreateProducts, validateBulkRows, groupBulkRows, MAX_ROWS };
