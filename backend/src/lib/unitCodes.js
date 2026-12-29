// Unique QR per physical piece (audit 64).
//
// Every piece gets its own code "<product NFS>-<sequence>" (NFS-001-0007).
// Lifecycle: AVAILABLE -> (in cart, client-side reservation) -> SOLD at
// checkout, removed from the available pool automatically. A return puts
// the unit back as RETURNED (on the shelf, scannable again) or DAMAGED
// (held aside, never sellable). Product-level NFS/barcode selling keeps
// working for pieces without a unit label: checkout then claims the
// oldest available unit codes FIFO so the pool stays in sync.
const { allocateNfsCode } = require('./nfs');
const { httpError } = require('./http');

const UNIT_STATUSES = ['AVAILABLE', 'SOLD', 'RETURNED', 'DAMAGED'];
const SELLABLE = ['AVAILABLE', 'RETURNED'];
const UNIT_CODE_RE = /^NFS-\d+-\d{4,}$/i;
const MAX_GENERATE_PER_CALL = 20000;

const normalizeUnitCode = (raw) => String(raw ?? '').trim().toUpperCase();
const isUnitCode = (raw) => UNIT_CODE_RE.test(normalizeUnitCode(raw));
const formatUnitCode = (nfsCode, sequence) => `${nfsCode}-${String(sequence).padStart(4, '0')}`;
// Whole pieces only: fractional stock (kg/litre) has no per-piece QR for
// the fraction; the remainder is reported, never silently rounded up.
const wholePieces = (qty) => Math.max(0, Math.floor(Number(qty) || 0));

async function ensureProductNfs(tx, product) {
  if (product.nfsCode) return product;
  const nfsCode = await allocateNfsCode(tx);
  return tx.product.update({ where: { id: product.id }, data: { nfsCode } });
}

// Generate `count` fresh unit codes for a product/variant. Sequence is
// per product (across variants) and never reused, even after a sale.
async function generateUnitCodes(tx, { product, variantId = null, count, createdBy = null, batchId = null }) {
  const n = wholePieces(count);
  if (n === 0) return [];
  if (n > MAX_GENERATE_PER_CALL) {
    throw httpError(`Too many unit QR codes at once (max ${MAX_GENERATE_PER_CALL}) — split the batch`, 413);
  }
  const p = await ensureProductNfs(tx, product);
  const last = await tx.unitCode.aggregate({ where: { productId: p.id }, _max: { sequence: true } });
  let seq = last._max.sequence || 0;
  const rows = [];
  for (let i = 0; i < n; i++) {
    seq += 1;
    rows.push({
      code: formatUnitCode(p.nfsCode, seq),
      productId: p.id,
      variantId: variantId ?? null,
      sequence: seq,
      status: 'AVAILABLE',
      batchId,
      createdBy,
    });
  }
  for (let i = 0; i < rows.length; i += 500) {
    await tx.unitCode.createMany({ data: rows.slice(i, i + 500) });
  }
  return rows.map((r) => r.code);
}

// Auto-generation hook for stock increases (new product, bulk, purchase
// receive, manual stock up). Only the added whole pieces get codes.
async function generateForStockIncrease(tx, { product, variantId = null, addedQty, createdBy = null }) {
  return generateUnitCodes(tx, { product, variantId, count: wholePieces(addedQty), createdBy });
}

async function availableCount(tx, productId, variantId = null) {
  return tx.unitCode.count({
    where: { productId, variantId: variantId ?? null, status: { in: SELLABLE } },
  });
}

// Backfill plan for existing stock: per variant (or plain product), how
// many pieces are in stock vs how many sellable unit codes exist.
async function backfillPlan(db) {
  const products = await db.product.findMany({
    include: { variants: { orderBy: { id: 'asc' } } },
    orderBy: { id: 'asc' },
  });
  const grouped = await db.unitCode.groupBy({
    by: ['productId', 'variantId'],
    where: { status: { in: SELLABLE } },
    _count: { _all: true },
  });
  const have = new Map(grouped.map((g) => [`${g.productId}:${g.variantId ?? 0}`, g._count._all]));
  const rows = [];
  for (const p of products) {
    const buckets = p.variants.length
      ? p.variants.map((v) => ({ variantId: v.id, variantLabel: [v.size, v.color, v.customValue].filter(Boolean).join(' · ') || null, stock: v.stock }))
      : [{ variantId: null, variantLabel: null, stock: p.stock }];
    for (const b of buckets) {
      const pieces = wholePieces(b.stock);
      const existing = have.get(`${p.id}:${b.variantId ?? 0}`) || 0;
      rows.push({
        productId: p.id,
        productName: p.name,
        nfsCode: p.nfsCode,
        variantId: b.variantId,
        variantLabel: b.variantLabel,
        stock: b.stock,
        pieces,
        existing,
        missing: Math.max(0, pieces - existing),
        excess: Math.max(0, existing - pieces),
        fractional: Math.round((b.stock - pieces) * 1000) / 1000,
      });
    }
  }
  return rows;
}

async function runBackfill(tx, { productId = null, createdBy = null } = {}) {
  const plan = (await backfillPlan(tx)).filter((r) => r.missing > 0 && (!productId || r.productId === productId));
  let generated = 0;
  const details = [];
  for (const row of plan) {
    const product = await tx.product.findUnique({ where: { id: row.productId } });
    const codes = await generateUnitCodes(tx, {
      product, variantId: row.variantId, count: row.missing, createdBy, batchId: 'backfill',
    });
    generated += codes.length;
    details.push({ ...row, generated: codes.length, from: codes[0] || null, to: codes[codes.length - 1] || null });
  }
  return { generated, details };
}

// Validate the unit codes a checkout line claims (scanned pieces). Each
// must exist, belong to this product/variant, and still be sellable.
async function planUnitCodes(tx, items, lines) {
  const plan = []; // [{ lineIndex, codes: [UnitCode] }]
  const seen = new Set();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const wanted = [...new Set((item.unitCodes || []).map(normalizeUnitCode).filter(Boolean))];
    if ((item.unitCodes || []).length !== wanted.length) {
      throw httpError('The same unit QR appears twice on this bill', 400);
    }
    if (wanted.length === 0) continue;
    if (wanted.length > item.quantity + 1e-9) {
      throw httpError(`More unit QR codes (${wanted.length}) than quantity (${item.quantity}) for "${lines[i].product.name}"`, 400);
    }
    for (const code of wanted) {
      if (seen.has(code)) throw httpError(`Unit QR ${code} appears twice on this bill`, 400);
      seen.add(code);
    }
    const units = await tx.unitCode.findMany({ where: { code: { in: wanted } } });
    const byCode = new Map(units.map((u) => [u.code, u]));
    const resolved = wanted.map((code) => {
      const u = byCode.get(code);
      if (!u) throw httpError(`Unit QR ${code} not found — generate it in Codes first`, 404);
      if (u.productId !== item.productId || (u.variantId ?? null) !== (item.variantId ?? null)) {
        throw httpError(`Unit QR ${code} belongs to a different product/variant`, 409);
      }
      if (u.status === 'SOLD') throw httpError(`Unit QR ${code} is already sold`, 409);
      if (u.status === 'DAMAGED') throw httpError(`Unit QR ${code} is damaged and cannot be sold`, 409);
      return u;
    });
    plan.push({ lineIndex: i, units: resolved });
  }
  return plan;
}

// After the invoice exists: scanned units become SOLD, and any remaining
// quantity sold without a scanned label claims the oldest available
// units FIFO, so sold pieces leave the available pool automatically
// either way. Fewer available units than quantity = label-less pieces
// (fallback); the mismatch shows in reconciliation, sale still completes.
async function recordUnitSales(tx, { unitPlan, items, created }) {
  const soldAt = new Date();
  const claimed = new Map(unitPlan.map((p) => [p.lineIndex, p.units]));
  const summary = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const invItem = created.items[i];
    const units = [...(claimed.get(i) || [])];
    const remaining = wholePieces(item.quantity) - units.length;
    if (remaining > 0) {
      const fifo = await tx.unitCode.findMany({
        where: {
          productId: item.productId,
          variantId: item.variantId ?? null,
          status: { in: SELLABLE },
          id: { notIn: units.map((u) => u.id) },
        },
        orderBy: { sequence: 'asc' },
        take: remaining,
      });
      units.push(...fifo);
    }
    for (const u of units) {
      // Conditional update: a unit claimed by a concurrent bill first
      // must not be sold twice.
      const res = await tx.unitCode.updateMany({
        where: { id: u.id, status: { in: SELLABLE } },
        data: { status: 'SOLD', invoiceItemId: invItem.id, soldAt, returnedAt: null },
      });
      if (res.count === 0) throw httpError(`Unit QR ${u.code} is already sold`, 409);
    }
    if (units.length) summary.push({ invoiceItemId: invItem.id, codes: units.map((u) => u.code) });
  }
  return summary;
}

// Returns: named unit codes come back, otherwise the oldest sold units of
// that invoice line. condition DAMAGED holds the piece aside; anything
// else puts it back on the shelf as RETURNED (scannable again).
async function recordUnitReturns(tx, { invoiceItemId, quantity, unitCodes, condition }) {
  const wanted = [...new Set((unitCodes || []).map(normalizeUnitCode).filter(Boolean))];
  let units;
  if (wanted.length) {
    if (wanted.length > quantity + 1e-9) {
      throw httpError(`More unit QR codes (${wanted.length}) than returned quantity (${quantity})`, 400);
    }
    units = await tx.unitCode.findMany({ where: { code: { in: wanted } } });
    const byCode = new Map(units.map((u) => [u.code, u]));
    units = wanted.map((code) => {
      const u = byCode.get(code);
      if (!u) throw httpError(`Unit QR ${code} not found`, 404);
      if (u.invoiceItemId !== invoiceItemId || u.status !== 'SOLD') {
        throw httpError(`Unit QR ${code} was not sold on this bill line`, 409);
      }
      return u;
    });
  } else {
    units = await tx.unitCode.findMany({
      where: { invoiceItemId, status: 'SOLD' },
      orderBy: { sequence: 'asc' },
      take: wholePieces(quantity),
    });
  }
  const status = condition === 'DAMAGED' ? 'DAMAGED' : 'RETURNED';
  for (const u of units) {
    await tx.unitCode.update({
      where: { id: u.id },
      data: { status, returnedAt: new Date(), soldAt: null },
    });
  }
  return units.map((u) => u.code);
}

// Invoice cancellation: its sold units go back on the shelf.
async function releaseInvoiceUnits(tx, invoiceItemIds) {
  if (!invoiceItemIds.length) return 0;
  const res = await tx.unitCode.updateMany({
    where: { invoiceItemId: { in: invoiceItemIds }, status: 'SOLD' },
    data: { status: 'RETURNED', returnedAt: new Date(), soldAt: null },
  });
  return res.count;
}

// Reconciliation: sellable unit codes vs stock pieces per product/variant.
async function reconcile(db) {
  const rows = await backfillPlan(db);
  const statusCounts = await db.unitCode.groupBy({ by: ['status'], _count: { _all: true } });
  const byStatus = Object.fromEntries(UNIT_STATUSES.map((s) => [s, 0]));
  for (const r of statusCounts) byStatus[r.status] = r._count._all;
  const mismatches = rows.filter((r) => r.missing > 0 || r.excess > 0);
  return {
    byStatus,
    total: Object.values(byStatus).reduce((a, b) => a + b, 0),
    mismatches,
    mismatchCount: mismatches.length,
    missingTotal: rows.reduce((s, r) => s + r.missing, 0),
    excessTotal: rows.reduce((s, r) => s + r.excess, 0),
  };
}

// Damage flow: marking stock damaged takes the oldest sellable units
// aside as DAMAGED; restoring brings damaged units back as RETURNED.
async function transitionUnits(tx, { productId, variantId = null, quantity, from, to }) {
  const units = await tx.unitCode.findMany({
    where: { productId, variantId: variantId ?? null, status: { in: from } },
    orderBy: { sequence: 'asc' },
    take: wholePieces(quantity),
  });
  for (const u of units) await tx.unitCode.update({ where: { id: u.id }, data: { status: to } });
  return units.length;
}

module.exports = {
  transitionUnits,
  UNIT_STATUSES, SELLABLE, normalizeUnitCode, isUnitCode, formatUnitCode, wholePieces,
  generateUnitCodes, generateForStockIncrease, availableCount,
  backfillPlan, runBackfill, planUnitCodes, recordUnitSales,
  recordUnitReturns, releaseInvoiceUnits, reconcile,
};
