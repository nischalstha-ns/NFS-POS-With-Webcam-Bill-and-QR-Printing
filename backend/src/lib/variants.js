// Size/color/custom product variants (fancy-store clothing). Optional per
// product: no variants = plain product, unchanged behaviour everywhere.

// Human label for a variant, e.g. "Size L · Red · Fabric: Cotton".
// Snapshotted onto InvoiceItem.variantLabel at sale time.
function variantLabel(v) {
  if (!v) return null;
  const parts = [];
  if (v.size) parts.push(`Size ${v.size}`);
  if (v.color) parts.push(v.color);
  if (v.customName && v.customValue) parts.push(`${v.customName}: ${v.customValue}`);
  else if (v.customValue) parts.push(v.customValue);
  return parts.length ? parts.join(' · ') : null;
}

// Normalises one client-supplied variant row. Throws {status:400} on junk.
function normalizeVariant(input) {
  const clean = (s, max) => {
    const v = typeof s === 'string' ? s.trim().slice(0, max) : '';
    return v || null;
  };
  const out = {
    size: clean(input?.size, 40),
    color: clean(input?.color, 60),
    customName: clean(input?.customName, 60),
    customValue: clean(input?.customValue, 80),
    barcode: clean(input?.barcode, 64),
    sellingPrice:
      input?.sellingPrice == null || input.sellingPrice === '' ? null : Number(input.sellingPrice),
    stock: input?.stock == null || input.stock === '' ? 0 : Number(input.stock),
  };
  if (!out.size && !out.color && !out.customValue) {
    throw Object.assign(new Error('Each variant needs a size, a color, or a custom value'), { status: 400 });
  }
  if (out.sellingPrice != null && (!Number.isFinite(out.sellingPrice) || out.sellingPrice < 0)) {
    throw Object.assign(new Error('Variant price must be a number of 0 or more'), { status: 400 });
  }
  if (!Number.isFinite(out.stock) || out.stock < 0 || out.stock > 1_000_000) {
    throw Object.assign(new Error('Variant stock must be between 0 and 1,000,000'), { status: 400 });
  }
  if (input?.id != null) {
    const id = Number(input.id);
    if (!Number.isInteger(id) || id <= 0) {
      throw Object.assign(new Error('Invalid variant id'), { status: 400 });
    }
    out.id = id;
  }
  return out;
}

// Validates a whole variant list: max rows, no duplicate label, no
// duplicate barcode within the list.
function normalizeVariants(list) {
  if (!Array.isArray(list)) {
    throw Object.assign(new Error('variants must be a list'), { status: 400 });
  }
  if (list.length > 200) {
    throw Object.assign(new Error('A product can have at most 200 variants'), { status: 400 });
  }
  const variants = list.map(normalizeVariant);
  const labels = new Set();
  const barcodes = new Set();
  for (const v of variants) {
    const label = variantLabel(v).toLowerCase();
    if (labels.has(label)) {
      throw Object.assign(new Error(`Duplicate variant "${variantLabel(v)}"`), { status: 400 });
    }
    labels.add(label);
    if (v.barcode) {
      if (barcodes.has(v.barcode)) {
        throw Object.assign(new Error(`Duplicate variant barcode "${v.barcode}"`), { status: 400 });
      }
      barcodes.add(v.barcode);
    }
  }
  return variants;
}

module.exports = { variantLabel, normalizeVariant, normalizeVariants };
