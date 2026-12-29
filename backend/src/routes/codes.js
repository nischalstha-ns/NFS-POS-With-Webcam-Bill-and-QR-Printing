const express = require('express');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin, verifyPassword } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { allocateNfsCode } = require('../lib/nfs');
const { getSettings } = require('../lib/settings');
const { buildZpl, buildEpl } = require('../lib/labels');
const { htmlLabelPage } = require('../lib/nfsLabel');
const { csvCell } = require('../lib/format');

const router = express.Router();
// Admin-only: NFS codes are never shown to cashiers or customers.
router.use(requireAuth, requireAdmin);

// GET /api/codes — all NFS codes in numeric order (products include NFS only
// for admins, so this is the canonical source for the admin codes list).
// Sorted numerically in JS: string order breaks past NFS-999
// ("NFS-1000" < "NFS-999" lexicographically).
router.get('/', async (req, res) => {
  const products = await prisma.product.findMany({
    where: { nfsCode: { not: null } },
    select: { id: true, nfsCode: true, barcode: true, name: true, sku: true },
  });
  const seq = (code) => Number(String(code).replace(/^NFS-/, '')) || 0;
  products.sort((a, b) => seq(a.nfsCode) - seq(b.nfsCode));
  res.json({ products });
});

// POST /api/codes/generate — allocate a new, never-used NFS number without
// creating a product (useful to pre-print a label for a future item).
router.post('/generate', async (req, res) => {
  const code = await allocateNfsCode();
  res.status(201).json({ nfsCode: code });
});

// POST /api/codes/reserve — allocate a fresh NFS code AND reserve it for
// the next product entry (Codes page dynamic QR). Every call returns a
// different, never-before-issued code. The reservation is consumed when a
// product is created with `reservedNfsCode`; until then it stays reserved
// and is never handed out again.
router.post('/reserve', async (req, res) => {
  const reserved = await prisma.$transaction(async (tx) => {
    const code = await allocateNfsCode(tx);
    return tx.reservedNfsCode.create({ data: { code, createdBy: req.user?.name || null } });
  });
  res.status(201).json({ nfsCode: reserved.code, reservedAt: reserved.createdAt });
});

// GET /api/codes/reserved — reserved codes not yet consumed by a product,
// newest first (so the admin can pick a pre-printed label at entry time).
router.get('/reserved', async (req, res) => {
  const reserved = await prisma.reservedNfsCode.findMany({
    where: { usedByProductId: null },
    orderBy: { id: 'desc' },
    take: 100,
  });
  res.json({ reserved: reserved.map((r) => ({ nfsCode: r.code, createdBy: r.createdBy, createdAt: r.createdAt })) });
});

// ---- Codes Center (audit 25 contracts; all admin-only via router.use) -----
const { validateCode, normalizeType, buildQrPayload, TYPES, STATUSES } = require('../lib/codes/engine');
const { normalizeLayout, normalizeMode, MAX_LABELS_PER_JOB } = require('../lib/codes/layout');
const { createLabelPdf, renderLabelPdfBuffer, createCalibrationPdf, pdfFilename } = require('../lib/codes/pdf');
const codesSvc = require('../lib/codes/service');
const { bridgeStatus, bridgeFetch, listPrinters } = require('../lib/codes/bridge');

const actor = (req) => req.user?.name || null;
const h = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (res.headersSent) { console.error(err); return; }
    const status = err.status || (err.code === 'P2002' ? 409 : err.code === 'P2025' ? 404 : 400);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.code === 'P2002' ? 'That code already exists' : err.message });
  }
};
const pageParams = (req) => {
  const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
  const pageSize = Math.min(200, Math.max(1, Math.floor(Number(req.query.pageSize)) || 50));
  return { page, pageSize, skip: (page - 1) * pageSize };
};
const dateRange = (req) => {
  const range = {};
  if (req.query.dateFrom) { const d = new Date(req.query.dateFrom); if (!Number.isNaN(d)) range.gte = d; }
  if (req.query.dateTo) { const d = new Date(req.query.dateTo); if (!Number.isNaN(d)) range.lte = d; }
  return Object.keys(range).length ? range : null;
};
const serializeEntry = (e, lastPrintedAt = null) => ({
  id: e.id, productId: e.productId, type: e.type, value: e.value,
  status: e.status, isPrimary: e.isPrimary, version: e.version,
  createdBy: e.createdBy, createdAt: e.createdAt, updatedAt: e.updatedAt,
  lastPrintedAt,
  product: e.product ? {
    id: e.product.id, name: e.product.name, sku: e.product.sku,
    nfsCode: e.product.nfsCode, barcode: e.product.barcode, sellingPrice: e.product.sellingPrice,
  } : null,
});
const serializeHistory = (r) => ({
  id: r.id, action: r.action, productId: r.productId, productCodeId: r.productCodeId,
  printJobId: r.printJobId, batchId: r.batchId, type: r.type, value: r.value,
  productName: r.productName, sku: r.sku, nfsCode: r.nfsCode, printerKey: r.printerKey,
  status: r.status, quantity: r.quantity,
  details: r.detailsJson ? codesSvc.safeJson(r.detailsJson, null) : null,
  createdBy: r.createdBy, createdAt: r.createdAt,
});

// Last print time per entry: history rows for the exact code, plus rows for
// the product (a label print shows the NFS code even when the barcode
// symbology was another code), whichever is later.
async function lastPrintedMap(entries) {
  const result = new Map();
  if (!entries.length) return result;
  const actions = { in: ['PDF_GENERATED', 'PRINT_SUBMITTED'] };
  // sort=lastPrintedAt passes EVERY entry here; an unchunked IN list past
  // ~1000 ids exceeds the query-parameter limit (Prisma P2029, verified at
  // 2006 products) and the whole list endpoint 400s. Chunk at 500.
  const chunkedGroupBy = async (by, ids) => {
    const rows = [];
    for (let i = 0; i < ids.length; i += 500) {
      rows.push(
        ...(await prisma.codeHistory.groupBy({
          by: [by],
          where: { [by]: { in: ids.slice(i, i + 500) }, action: actions },
          _max: { createdAt: true },
        }))
      );
    }
    return rows;
  };
  const [byCode, byProduct] = await Promise.all([
    chunkedGroupBy('productCodeId', entries.map((e) => e.id)),
    chunkedGroupBy('productId', [...new Set(entries.map((e) => e.productId).filter(Boolean))]),
  ]);
  const codeMap = new Map(byCode.map((r) => [r.productCodeId, r._max.createdAt]));
  const productMap = new Map(byProduct.map((r) => [r.productId, r._max.createdAt]));
  for (const e of entries) {
    const dates = [codeMap.get(e.id), productMap.get(e.productId)].filter(Boolean);
    if (dates.length) result.set(e.id, new Date(Math.max(...dates.map((d) => d.getTime()))));
  }
  return result;
}

// GET /api/codes/overview — real counts, nothing estimated.
router.get('/overview', h(async (req, res) => {
  await codesSvc.ensureAllNfsMirrors();
  const [productTotal, withNfs, byType, byStatus, jobsByStatus, printerCount, templateCount, recent, recentCodes] = await Promise.all([
    prisma.product.count(),
    prisma.product.count({ where: { nfsCode: { not: null } } }),
    prisma.productCode.groupBy({ by: ['type'], _count: { _all: true } }),
    prisma.productCode.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.printJob.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.printer.count(),
    prisma.printTemplate.count(),
    prisma.codeHistory.findMany({ orderBy: { id: 'desc' }, take: 10 }),
    prisma.productCode.findMany({ orderBy: { id: 'desc' }, take: 10, include: { product: true } }),
  ]);
  const counts = (rows, key) => Object.fromEntries(rows.map((r) => [r[key], r._count._all]));
  const codeTotal = byStatus.reduce((s, r) => s + r._count._all, 0);
  res.json({
    products: { total: productTotal, withNfs, missing: productTotal - withNfs },
    codes: { total: codeTotal, byType: counts(byType, 'type'), byStatus: counts(byStatus, 'status'), missing: productTotal - withNfs },
    jobs: { total: jobsByStatus.reduce((s, r) => s + r._count._all, 0), byStatus: counts(jobsByStatus, 'status') },
    printers: { known: printerCount },
    templates: { total: templateCount },
    recent: recent.map(serializeHistory),
    recentCodes: recentCodes.map((e) => serializeEntry(e)),
  });
}));

// GET /api/codes/list?search&status&type&sort&page&pageSize&dateFrom&dateTo
router.get('/list', h(async (req, res) => {
  await codesSvc.ensureAllNfsMirrors();
  const { page, pageSize, skip } = pageParams(req);
  const where = {};
  const type = req.query.type ? normalizeType(req.query.type) : null;
  if (req.query.type && !type) return res.status(400).json({ error: `Unknown code type: ${req.query.type}` });
  if (type) where.type = type;
  if (req.query.status) {
    const status = String(req.query.status).toUpperCase();
    if (!STATUSES.includes(status)) return res.status(400).json({ error: `Unknown status: ${req.query.status}` });
    where.status = status;
  }
  const range = dateRange(req);
  if (range) where.createdAt = range;
  const search = String(req.query.search || '').trim();
  if (search) {
    where.OR = [
      { value: { contains: search } },
      { product: { name: { contains: search } } },
      { product: { sku: { contains: search } } },
      { product: { nfsCode: { contains: search } } },
      { product: { barcode: { contains: search } } },
    ];
  }
  const sort = String(req.query.sort || 'createdAt');
  const dir = String(req.query.order || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const orderBy = {
    createdAt: { createdAt: dir }, updatedAt: { updatedAt: dir },
    value: { value: dir === 'desc' ? 'desc' : 'asc' }, type: { type: 'asc' }, status: { status: 'asc' },
  }[sort] || { createdAt: 'desc' };
  const total = await prisma.productCode.count({ where });
  let entries;
  if (sort === 'lastPrintedAt') {
    const all = await prisma.productCode.findMany({ where, include: { product: true } });
    const map = await lastPrintedMap(all);
    all.sort((a, b) => {
      const av = map.get(a.id)?.getTime() || 0;
      const bv = map.get(b.id)?.getTime() || 0;
      return dir === 'asc' ? av - bv : bv - av;
    });
    entries = all.slice(skip, skip + pageSize).map((e) => serializeEntry(e, map.get(e.id) || null));
  } else {
    const rows = await prisma.productCode.findMany({ where, include: { product: true }, orderBy, skip, take: pageSize });
    const map = await lastPrintedMap(rows);
    entries = rows.map((e) => serializeEntry(e, map.get(e.id) || null));
  }
  res.json({ entries, items: entries, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
}));

// POST /api/codes/validate {type, value, checkDigit?}
router.post('/validate', h(async (req, res) => {
  const result = validateCode(req.body?.type, req.body?.value, { checkDigit: req.body?.checkDigit === true, expectCheckDigit: req.body?.expectCheckDigit === true });
  res.json(result);
}));

// POST /api/codes/products/:id/codes {type, value?, isPrimary?} — assign or
// generate a code for a product. GTIN types require a real GTIN value.
router.post('/products/:id/codes', h(async (req, res) => {
  const productId = Number(req.params.id);
  const type = normalizeType(req.body?.type);
  if (!Number.isInteger(productId)) return res.status(400).json({ error: 'Invalid product id' });
  if (!type) return res.status(400).json({ error: `Unknown code type: ${req.body?.type}. Expected one of ${TYPES.join(', ')}` });
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const settings = await codesSvc.getPrintSettings();
  let value = req.body?.value == null ? '' : String(req.body.value).trim();
  let generated = false;

  if (type === 'NFS') {
    if (product.nfsCode) {
      if (value && value !== product.nfsCode) {
        return res.status(409).json({ error: `Product already has NFS code ${product.nfsCode}; use regenerate to replace it` });
      }
      const mirror = await codesSvc.ensureNfsMirror(product, prisma, actor(req));
      const entry = await prisma.productCode.findUnique({ where: { id: mirror.id }, include: { product: true } });
      return res.json({ entry: serializeEntry(entry), generated: false });
    }
    const entry = await prisma.$transaction(async (tx) => {
      const code = await allocateNfsCode(tx);
      const updated = await tx.product.update({ where: { id: product.id }, data: { nfsCode: code } });
      const mirror = await codesSvc.ensureNfsMirror(updated, tx, actor(req));
      await codesSvc.recordHistory(tx, {
        action: 'CODE_GENERATED', productId: product.id, productCodeId: mirror.id,
        type, value: code, productName: product.name, sku: product.sku, nfsCode: code,
        status: 'ACTIVE', createdBy: actor(req),
      });
      return tx.productCode.findUnique({ where: { id: mirror.id }, include: { product: true } });
    });
    return res.status(201).json({ entry: serializeEntry(entry), generated: true });
  }

  if (!value) {
    generated = true;
    if (type === 'QR') value = buildQrPayload(product, settings.qr);
    else if (type === 'CODE128') value = product.nfsCode || product.sku || product.barcode || '';
    else if (type === 'CODE39') value = (product.nfsCode || product.sku || product.barcode || '').toUpperCase();
    else return res.status(400).json({ error: `${type} requires a real GTIN value; it cannot be generated from an internal code` });
  }
  const v = validateCode(type, value, { checkDigit: req.body?.checkDigit === true, expectCheckDigit: req.body?.expectCheckDigit === true });
  if (!v.valid) return res.status(400).json({ error: v.errors.join('; '), errors: v.errors });
  value = v.normalizedValue;
  // CODE39 with mod-43 requested: store (and therefore print) the check
  // character as part of the value, unless the caller already included it.
  if (type === 'CODE39' && req.body?.checkDigit === true && req.body?.expectCheckDigit !== true) value += v.checkDigit;

  const existing = await prisma.productCode.findUnique({ where: { type_value: { type, value } }, include: { product: true } });
  if (existing) {
    if (existing.productId && existing.productId !== product.id) {
      return res.status(409).json({ error: `${type} ${value} is already assigned to ${existing.product?.name || `product #${existing.productId}`}` });
    }
    const entry = await prisma.productCode.update({
      where: { id: existing.id },
      data: { productId: product.id, status: 'ACTIVE', ...(req.body?.isPrimary ? { isPrimary: true } : {}) },
      include: { product: true },
    });
    if (req.body?.isPrimary) {
      await prisma.productCode.updateMany({ where: { productId: product.id, id: { not: entry.id } }, data: { isPrimary: false } });
    }
    return res.json({ entry: serializeEntry(entry), generated: false });
  }

  const entry = await prisma.$transaction(async (tx) => {
    if (req.body?.isPrimary) {
      await tx.productCode.updateMany({ where: { productId: product.id }, data: { isPrimary: false } });
    }
    const created = await tx.productCode.create({
      data: { productId: product.id, type, value, status: 'ACTIVE', isPrimary: Boolean(req.body?.isPrimary), createdBy: actor(req) },
      include: { product: true },
    });
    await tx.codeVersion.create({
      data: { productCodeId: created.id, productId: product.id, type, value, version: 1, status: 'ACTIVE', reason: generated ? 'generated' : 'assigned', createdBy: actor(req) },
    });
    await codesSvc.recordHistory(tx, {
      action: generated ? 'CODE_GENERATED' : 'CODE_ASSIGNED', productId: product.id, productCodeId: created.id,
      type, value, productName: product.name, sku: product.sku, nfsCode: product.nfsCode,
      status: 'ACTIVE', createdBy: actor(req),
    });
    return created;
  });
  res.status(201).json({ entry: serializeEntry(entry), generated });
}));

// POST /api/codes/products/:id/regenerate {confirm:true} — archive the old
// NFS code, allocate a fresh one atomically, keep full version history.
router.post('/products/:id/regenerate', h(async (req, res) => {
  if (req.body?.confirm !== true) {
    return res.status(400).json({ error: 'Regenerating an NFS code archives the old code forever. Send {confirm:true} to proceed.' });
  }
  const productId = Number(req.params.id);
  if (!Number.isInteger(productId)) return res.status(400).json({ error: 'Invalid product id' });
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const result = await prisma.$transaction(async (tx) => {
    const oldCode = product.nfsCode;
    let oldEntry = null;
    let nextVersion = 1;
    if (oldCode) {
      oldEntry = await codesSvc.ensureNfsMirror(product, tx, actor(req));
      nextVersion = (oldEntry?.version || 1) + 1;
      if (oldEntry) {
        await tx.codeVersion.create({
          data: { productCodeId: oldEntry.id, productId: product.id, type: 'NFS', value: oldCode, version: oldEntry.version, status: 'ARCHIVED', reason: 'regenerated', createdBy: actor(req) },
        });
        await tx.productCode.update({ where: { id: oldEntry.id }, data: { status: 'ARCHIVED', isPrimary: false } });
      }
    }
    const newCode = await allocateNfsCode(tx);
    const updated = await tx.product.update({ where: { id: product.id }, data: { nfsCode: newCode } });
    const mirror = await tx.productCode.create({
      data: { productId: product.id, type: 'NFS', value: newCode, status: 'ACTIVE', isPrimary: true, version: nextVersion, createdBy: actor(req) },
    });
    await tx.codeVersion.create({
      data: { productCodeId: mirror.id, productId: product.id, type: 'NFS', value: newCode, version: nextVersion, status: 'ACTIVE', reason: oldCode ? `regenerated from ${oldCode}` : 'generated', createdBy: actor(req) },
    });
    await codesSvc.recordHistory(tx, {
      action: 'CODE_REGENERATED', productId: product.id, productCodeId: mirror.id,
      type: 'NFS', value: newCode, productName: product.name, sku: product.sku, nfsCode: newCode,
      status: 'ACTIVE', createdBy: actor(req), details: { oldCode, newCode, oldProductCodeId: oldEntry?.id ?? null },
    });
    const entry = await tx.productCode.findUnique({ where: { id: mirror.id }, include: { product: true } });
    return { entry, oldCode, newCode, product: updated };
  });
  res.json({ entry: serializeEntry(result.entry), oldCode: result.oldCode, newCode: result.newCode, nfsCode: result.newCode });
}));

// POST /api/codes/entries/:id/deactivate|archive|restore
for (const [verb, status, action] of [
  ['deactivate', 'DEACTIVATED', 'CODE_DEACTIVATED'],
  ['archive', 'ARCHIVED', 'CODE_ARCHIVED'],
  ['restore', 'ACTIVE', 'CODE_RESTORED'],
]) {
  router.post(`/entries/:id/${verb}`, h(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid entry id' });
    const existing = await prisma.productCode.findUnique({ where: { id }, include: { product: true } });
    if (!existing) return res.status(404).json({ error: 'Code entry not found' });
    const entry = await prisma.$transaction(async (tx) => {
      const updated = await tx.productCode.update({
        where: { id },
        data: { status, ...(status !== 'ACTIVE' ? { isPrimary: false } : {}) },
        include: { product: true },
      });
      await codesSvc.recordHistory(tx, {
        action, productId: existing.productId, productCodeId: id, type: existing.type, value: existing.value,
        productName: existing.product?.name ?? null, sku: existing.product?.sku ?? null,
        nfsCode: existing.product?.nfsCode ?? null, status, createdBy: actor(req),
      });
      return updated;
    });
    res.json({ entry: serializeEntry(entry) });
  }));
}

// ---- Unique unit QR (audit 64; admin-only via router.use) -----------------
const unitSvc = require('../lib/unitCodes');
const serializeUnit = (u) => ({
  id: u.id, code: u.code, productId: u.productId, variantId: u.variantId,
  sequence: u.sequence, status: u.status, invoiceItemId: u.invoiceItemId,
  soldAt: u.soldAt, returnedAt: u.returnedAt, printedAt: u.printedAt,
  createdAt: u.createdAt,
  product: u.product ? { id: u.product.id, name: u.product.name, nfsCode: u.product.nfsCode, sellingPrice: u.product.sellingPrice } : null,
  variantLabel: u.variant ? [u.variant.size, u.variant.color, u.variant.customValue].filter(Boolean).join(' · ') || null : null,
});
const unitInclude = { product: true, variant: true };

// GET /api/codes/units?search&status&productId&page&pageSize
router.get('/units', h(async (req, res) => {
  const { page, pageSize, skip } = pageParams(req);
  const where = {};
  if (req.query.status) {
    const status = String(req.query.status).toUpperCase();
    if (!unitSvc.UNIT_STATUSES.includes(status)) return res.status(400).json({ error: `Unknown status: ${req.query.status}` });
    where.status = status;
  }
  if (req.query.productId) where.productId = Number(req.query.productId);
  const search = String(req.query.search || '').trim();
  if (search) {
    where.OR = [
      { code: { contains: search.toUpperCase() } },
      { product: { name: { contains: search } } },
      { product: { nfsCode: { contains: search.toUpperCase() } } },
    ];
  }
  const [total, rows, summary] = await Promise.all([
    prisma.unitCode.count({ where }),
    prisma.unitCode.findMany({ where, include: unitInclude, orderBy: [{ productId: 'asc' }, { sequence: 'asc' }], skip, take: pageSize }),
    unitSvc.reconcile(prisma),
  ]);
  res.json({ units: rows.map(serializeUnit), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)), summary });
}));

// GET /api/codes/units/backfill-preview — counts only, writes nothing.
router.get('/units/backfill-preview', h(async (req, res) => {
  const plan = await unitSvc.backfillPlan(prisma);
  res.json({
    rows: plan,
    missingTotal: plan.reduce((s, r) => s + r.missing, 0),
    excessTotal: plan.reduce((s, r) => s + r.excess, 0),
    productsNeeding: plan.filter((r) => r.missing > 0).length,
  });
}));

// POST /api/codes/units/backfill {productId?} — generate missing unit QRs
// for existing stock (admin action; preview first in the UI).
router.post('/units/backfill', h(async (req, res) => {
  const productId = req.body?.productId ? Number(req.body.productId) : null;
  const result = await prisma.$transaction(
    (tx) => unitSvc.runBackfill(tx, { productId, createdBy: actor(req) }),
    { timeout: 120000, maxWait: 10000 }
  );
  audit(req, 'codes.unit-backfill', 'UnitCode', null, { generated: result.generated, productId });
  await codesSvc.recordHistory(prisma, {
    action: 'UNIT_QR_BACKFILL', quantity: result.generated, createdBy: actor(req),
    details: { productId, details: result.details.slice(0, 50) },
  });
  res.status(201).json(result);
}));

// POST /api/codes/units/generate {productId, variantId?, quantity}
router.post('/units/generate', h(async (req, res) => {
  const productId = Number(req.body?.productId);
  const quantity = Math.floor(Number(req.body?.quantity));
  if (!Number.isInteger(productId) || productId <= 0) return res.status(400).json({ error: 'Invalid product id' });
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 5000) {
    return res.status(400).json({ error: 'Quantity must be between 1 and 5000' });
  }
  const product = await prisma.product.findUnique({ where: { id: productId } });
  if (!product) return res.status(404).json({ error: 'Product not found' });
  let variantId = req.body?.variantId ? Number(req.body.variantId) : null;
  if (variantId) {
    const variant = await prisma.productVariant.findFirst({ where: { id: variantId, productId } });
    if (!variant) return res.status(400).json({ error: 'Variant does not belong to this product' });
  }
  const codes = await prisma.$transaction((tx) =>
    unitSvc.generateUnitCodes(tx, { product, variantId, count: quantity, createdBy: actor(req), batchId: 'manual' })
  );
  audit(req, 'codes.unit-generate', 'UnitCode', null, { productId, variantId, quantity });
  await codesSvc.recordHistory(prisma, {
    action: 'UNIT_QR_GENERATED', productId, productName: product.name, nfsCode: product.nfsCode,
    quantity, createdBy: actor(req), details: { from: codes[0], to: codes[codes.length - 1], variantId },
  });
  const created = await prisma.unitCode.findMany({ where: { code: { in: codes } }, select: { id: true, code: true }, orderBy: { sequence: 'asc' } });
  res.status(201).json({ codes, generated: codes.length, unitIds: created.map((u) => u.id) });
}));

// POST /api/codes/units/:id/status {status} — manual correction between
// AVAILABLE/RETURNED/DAMAGED. SOLD is only set by checkout.
router.post('/units/:id/status', h(async (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status || '').toUpperCase();
  if (!['AVAILABLE', 'RETURNED', 'DAMAGED'].includes(status)) {
    return res.status(400).json({ error: 'Status must be AVAILABLE, RETURNED or DAMAGED (SOLD is set by checkout)' });
  }
  const existing = await prisma.unitCode.findUnique({ where: { id }, include: unitInclude });
  if (!existing) return res.status(404).json({ error: 'Unit code not found' });
  if (existing.status === 'SOLD') return res.status(409).json({ error: 'A sold unit cannot be changed here — process a return instead' });
  const unit = await prisma.unitCode.update({ where: { id }, data: { status }, include: unitInclude });
  audit(req, 'codes.unit-status', 'UnitCode', id, { code: unit.code, from: existing.status, to: status });
  res.json({ unit: serializeUnit(unit) });
}));

// GET /api/codes/units/reconcile — available units vs stock mismatches.
router.get('/units/reconcile', h(async (req, res) => {
  res.json(await unitSvc.reconcile(prisma));
}));

// POST /api/codes/units/print {unitIds, layout?, output?, printerKey?} —
// one label per unit, QR payload = the unique unit code.
router.post('/units/print', h(async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body?.unitIds) ? req.body.unitIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length === 0) return res.status(400).json({ error: 'Select at least one unit label' });
  if (ids.length > 2000) return res.status(413).json({ error: 'Too many labels (max 2000 per job)' });
  const units = await prisma.unitCode.findMany({ where: { id: { in: ids } }, include: unitInclude, orderBy: { sequence: 'asc' } });
  if (units.length !== ids.length) return res.status(404).json({ error: 'Some unit codes were not found' });
  const { job, created } = await codesSvc.createPrintJob(prisma, {
    mode: 'qr',
    output: req.body?.output || 'pdf',
    printerKey: req.body?.printerKey,
    layout: req.body?.layout,
    templateId: req.body?.templateId,
    items: units.map((u) => ({
      productId: u.productId, unitCode: u.code, copies: 1, barcode: false, qr: true,
      variantLabel: u.variant ? [u.variant.size, u.variant.color, u.variant.customValue].filter(Boolean).join(' · ') || null : null,
    })),
  }, actor(req));
  await prisma.unitCode.updateMany({ where: { id: { in: ids } }, data: { printedAt: new Date() } });
  audit(req, 'codes.unit-print', 'PrintJob', job.id, { labels: ids.length });
  res.status(201).json({ job: codesSvc.serializeJob(job), created, labels: ids.length });
}));

// ---- History ----------------------------------------------------------------
function historyWhere(req) {
  const where = {};
  if (req.query.action) where.action = String(req.query.action);
  if (req.query.productId) where.productId = Number(req.query.productId);
  if (req.query.printer) where.printerKey = String(req.query.printer);
  if (req.query.status) where.status = String(req.query.status);
  const range = dateRange(req);
  if (range) where.createdAt = range;
  const search = String(req.query.search || '').trim();
  if (search) {
    where.OR = [
      { value: { contains: search } }, { productName: { contains: search } },
      { sku: { contains: search } }, { nfsCode: { contains: search } },
      { action: { contains: search } }, { printerKey: { contains: search } },
    ];
  }
  return where;
}

router.get('/history', h(async (req, res) => {
  const { page, pageSize, skip } = pageParams(req);
  const where = historyWhere(req);
  const [total, rows] = await Promise.all([
    prisma.codeHistory.count({ where }),
    prisma.codeHistory.findMany({ where, orderBy: { id: 'desc' }, skip, take: pageSize }),
  ]);
  res.json({ history: rows.map(serializeHistory), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
}));

router.get('/history/export.csv', h(async (req, res) => {
  const rows = await prisma.codeHistory.findMany({ where: historyWhere(req), orderBy: { id: 'asc' }, take: 10000 });
  const header = ['id', 'createdAt', 'action', 'productId', 'productCodeId', 'printJobId', 'batchId', 'type', 'value', 'productName', 'sku', 'nfsCode', 'printerKey', 'status', 'quantity', 'createdBy'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(header.map((k) => csvCell(k === 'createdAt' ? r.createdAt.toISOString() : r[k])).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  audit(req, 'export.codes-history', 'CodeHistory', null, { rows: rows.length });
  res.setHeader('Content-Disposition', 'attachment; filename="nfs-codes-history.csv"');
  res.send(`${lines.join('\r\n')}\r\n`);
}));

// ---- Settings -----------------------------------------------------------------
router.get('/settings', h(async (req, res) => {
  const s = await codesSvc.getPrintSettings();
  res.json({ qr: s.qr, bridgeUrl: s.bridgeUrl, bridgeUrlFromEnv: s.bridgeUrlFromEnv, tokenSet: s.tokenSet, bridgeTokenSet: s.tokenSet });
}));

router.put('/settings', h(async (req, res) => {
  // Stored-secret guard: if a bridge token is saved (DB or env) and the
  // bridge URL moves to a different origin, every later bridge call would
  // send that token to the new host. Require the admin password, unless a
  // fresh token is supplied in the same request (re-entry) or the token
  // is explicitly cleared (bridgeToken: '').
  const body = req.body || {};
  if (body.bridgeUrl !== undefined && body.bridgeToken === undefined) {
    const current = await codesSvc.getPrintSettings();
    const originOf = (raw) => { try { return new URL(String(raw || '')).origin; } catch { return String(raw || '').trim().replace(/\/+$/, ''); } };
    if (current.tokenSet && originOf(body.bridgeUrl) !== originOf(current.bridgeUrl)) {
      const ok = await verifyPassword(req.user.id, body.confirmPassword, req);
      if (!ok) {
        return res.status(401).json({
          error: 'The saved bridge token would be sent to a different address. Re-enter the token, or confirm your password to continue.',
          code: 'PASSWORD_CONFIRM_REQUIRED',
        });
      }
      audit(req, 'codes.bridge-secret-new-destination', 'PrintSetting', null, { from: current.bridgeUrl, to: String(body.bridgeUrl || '') });
    }
  }
  const s = await codesSvc.putPrintSettings(body);
  await codesSvc.recordHistory(prisma, {
    action: 'SETTINGS_UPDATED', createdBy: actor(req),
    details: { qr: s.qr, bridgeUrl: s.bridgeUrl, tokenSet: s.tokenSet },
  });
  res.json({ qr: s.qr, bridgeUrl: s.bridgeUrl, bridgeUrlFromEnv: s.bridgeUrlFromEnv, tokenSet: s.tokenSet, bridgeTokenSet: s.tokenSet });
}));

// ---- Templates ------------------------------------------------------------------
async function ensureSeedTemplates() {
  const flag = await prisma.printSetting.findUnique({ where: { key: 'templatesSeeded' } });
  if (flag) return;
  await codesSvc.seedTemplates();
  await prisma.printSetting.upsert({
    where: { key: 'templatesSeeded' },
    create: { key: 'templatesSeeded', value: new Date().toISOString() },
    update: { value: new Date().toISOString() },
  });
}

router.get('/templates', h(async (req, res) => {
  await ensureSeedTemplates();
  const templates = await prisma.printTemplate.findMany({ orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  res.json({ templates: templates.map(codesSvc.serializeTemplate) });
}));

router.post('/templates', h(async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Template name is required' });
  const layout = normalizeLayout(req.body?.layout || {});
  const template = await prisma.printTemplate.create({
    data: {
      name: name.slice(0, 120), description: req.body?.description ? String(req.body.description).slice(0, 300) : null,
      mode: normalizeMode(req.body?.mode), layoutJson: JSON.stringify(layout),
      isDefault: Boolean(req.body?.isDefault), createdBy: actor(req),
    },
  });
  if (template.isDefault) {
    await prisma.printTemplate.updateMany({ where: { id: { not: template.id } }, data: { isDefault: false } });
  }
  await codesSvc.recordHistory(prisma, { action: 'TEMPLATE_CREATED', createdBy: actor(req), details: { templateId: template.id, name } });
  res.status(201).json({ template: codesSvc.serializeTemplate(template) });
}));

router.put('/templates/:id', h(async (req, res) => {
  const id = Number(req.params.id);
  const existing = await prisma.printTemplate.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: 'Template not found' });
  const data = {};
  if (req.body?.name !== undefined) {
    const name = String(req.body.name).trim();
    if (!name) return res.status(400).json({ error: 'Template name is required' });
    data.name = name.slice(0, 120);
  }
  if (req.body?.description !== undefined) data.description = req.body.description ? String(req.body.description).slice(0, 300) : null;
  if (req.body?.mode !== undefined) data.mode = normalizeMode(req.body.mode);
  if (req.body?.layout !== undefined) data.layoutJson = JSON.stringify(normalizeLayout(req.body.layout));
  if (req.body?.isDefault !== undefined) data.isDefault = Boolean(req.body.isDefault);
  const template = await prisma.printTemplate.update({ where: { id }, data });
  if (template.isDefault) {
    await prisma.printTemplate.updateMany({ where: { id: { not: id } }, data: { isDefault: false } });
  }
  await codesSvc.recordHistory(prisma, { action: 'TEMPLATE_UPDATED', createdBy: actor(req), details: { templateId: id, name: template.name } });
  res.json({ template: codesSvc.serializeTemplate(template) });
}));

router.delete('/templates/:id', h(async (req, res) => {
  const id = Number(req.params.id);
  const existing = await prisma.printTemplate.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: 'Template not found' });
  await prisma.printTemplate.delete({ where: { id } });
  await codesSvc.recordHistory(prisma, { action: 'TEMPLATE_DELETED', createdBy: actor(req), details: { templateId: id, name: existing.name } });
  res.json({ deleted: true, id });
}));

router.post('/templates/:id/duplicate', h(async (req, res) => {
  const id = Number(req.params.id);
  const existing = await prisma.printTemplate.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: 'Template not found' });
  let name = String(req.body?.name || `${existing.name} copy`).trim().slice(0, 120);
  if (await prisma.printTemplate.findUnique({ where: { name } })) {
    name = `${name} ${new Date().toISOString().slice(11, 19)}`.slice(0, 120);
  }
  const template = await prisma.printTemplate.create({
    data: {
      name, description: existing.description, mode: existing.mode,
      layoutJson: existing.layoutJson, isDefault: false, isSeed: false, createdBy: actor(req),
    },
  });
  await codesSvc.recordHistory(prisma, { action: 'TEMPLATE_DUPLICATED', createdBy: actor(req), details: { templateId: template.id, fromTemplateId: id, name } });
  res.status(201).json({ template: codesSvc.serializeTemplate(template) });
}));

// ---- Print jobs / queue -----------------------------------------------------------
let recoveryPromise = null;
const ensureRecovered = () => {
  if (!recoveryPromise) recoveryPromise = codesSvc.recoverJobs().catch((err) => { console.error('codes job recovery failed:', err.message); });
  return recoveryPromise;
};

async function recordJobItemHistory(job, action, createdBy, status) {
  for (const item of job.items || []) {
    if (item.status === 'FAILED' || item.status === 'CANCELLED') continue;
    await codesSvc.recordHistory(prisma, {
      action, productId: item.productId, productCodeId: item.productCodeId, printJobId: job.id,
      batchId: job.batchId, type: item.barcodeType, value: item.barcodeValue,
      productName: item.productName, sku: item.sku, nfsCode: item.nfsCode,
      printerKey: job.printerKey, status, quantity: item.copies, createdBy,
    });
  }
}

// Submit a bridge-output job: render the PDF and POST it to the bridge.
// Honest outcomes only: SUBMITTED when the bridge accepts, FAILED otherwise
// (never COMPLETED — the bridge/OS spooler cannot prove paper came out).
async function submitJobToBridge(job, createdBy) {
  const fresh = await prisma.printJob.findUnique({ where: { id: job.id }, include: { items: true } });
  if (!fresh.printerKey) {
    const updated = await prisma.printJob.update({
      where: { id: job.id }, data: { status: 'FAILED', error: 'Bridge output needs a printerKey' }, include: { items: true },
    });
    await codesSvc.recordHistory(prisma, { action: 'PRINT_FAILED', printJobId: job.id, batchId: job.batchId, status: 'FAILED', quantity: job.totalLabels, createdBy, details: { error: updated.error } });
    return updated;
  }
  await prisma.printJob.update({ where: { id: job.id }, data: { status: 'RENDERING', startedAt: new Date(), error: null } });
  try {
    const shop = await getSettings();
    const { buffer, labelCount, failedLabels } = await renderLabelPdfBuffer({
      items: fresh.items, layout: codesSvc.safeJson(fresh.layoutJson, {}), mode: fresh.mode, symbol: shop?.currencySymbol || '',
    });
    await prisma.printJob.update({ where: { id: job.id }, data: { status: 'SUBMITTED', progress: 50 } });
    const r = await bridgeFetch(prisma, '/print', {
      method: 'POST',
      body: { printerKey: fresh.printerKey, kind: 'pdf', copies: 1, dataBase64: buffer.toString('base64') },
    });
    if (!r.ok) throw new Error(r.error || 'Bridge rejected the job');
    const updated = await prisma.printJob.update({
      where: { id: job.id },
      data: { status: 'SUBMITTED', progress: 100, completedLabels: labelCount, failedLabels, error: null },
      include: { items: true },
    });
    await prisma.printJobItem.updateMany({ where: { jobId: job.id, status: 'QUEUED' }, data: { status: 'SUBMITTED' } });
    const withItems = await prisma.printJob.findUnique({ where: { id: job.id }, include: { items: true } });
    await codesSvc.recordHistory(prisma, {
      action: 'PRINT_SUBMITTED', printJobId: job.id, batchId: job.batchId, printerKey: fresh.printerKey,
      status: 'SUBMITTED', quantity: labelCount, createdBy, details: { bridge: r.data ?? null },
    });
    await recordJobItemHistory(withItems, 'PRINT_SUBMITTED', createdBy, 'SUBMITTED');
    return withItems;
  } catch (err) {
    const updated = await prisma.printJob.update({
      where: { id: job.id }, data: { status: 'FAILED', error: err.message, progress: 0 }, include: { items: true },
    });
    await codesSvc.recordHistory(prisma, {
      action: 'PRINT_FAILED', printJobId: job.id, batchId: job.batchId, printerKey: fresh.printerKey,
      status: 'FAILED', quantity: job.totalLabels, createdBy, details: { error: err.message },
    });
    return updated;
  }
}

router.post('/jobs', h(async (req, res) => {
  await ensureRecovered();
  const { job, created } = await codesSvc.createPrintJob(prisma, req.body || {}, actor(req));
  let final = job;
  if (created && job.output === 'bridge' && job.status === 'QUEUED') {
    final = await submitJobToBridge(job, actor(req));
  }
  res.status(created ? 201 : 200).json({ job: codesSvc.serializeJob(final, { withItems: true }), created });
}));

router.get('/jobs', h(async (req, res) => {
  await ensureRecovered();
  const { page, pageSize, skip } = pageParams(req);
  const where = {};
  if (req.query.status) where.status = String(req.query.status).toUpperCase();
  if (req.query.output) where.output = String(req.query.output);
  if (req.query.printer) where.printerKey = String(req.query.printer);
  const range = dateRange(req);
  if (range) where.createdAt = range;
  const [total, jobs] = await Promise.all([
    prisma.printJob.count({ where }),
    prisma.printJob.findMany({ where, orderBy: { id: 'desc' }, skip, take: pageSize }),
  ]);
  res.json({ jobs: jobs.map((j) => codesSvc.serializeJob(j)), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
}));

router.get('/jobs/:id', h(async (req, res) => {
  await ensureRecovered();
  const job = await prisma.printJob.findUnique({ where: { id: Number(req.params.id) }, include: { items: true } });
  if (!job) return res.status(404).json({ error: 'Print job not found' });
  res.json({ job: codesSvc.serializeJob(job, { withItems: true }) });
}));

async function jobTransition(req, res, { from, to, action, itemStatus }) {
  await ensureRecovered();
  const job = await prisma.printJob.findUnique({ where: { id: Number(req.params.id) }, include: { items: true } });
  if (!job) return res.status(404).json({ error: 'Print job not found' });
  if (!from.includes(job.status)) {
    return res.status(409).json({ error: `Job is ${job.status}; cannot ${action.toLowerCase().replace('job_', '')} it now` });
  }
  // Compare-and-swap on the status we read: two concurrent transitions
  // (pause+cancel, resume+cancel) both used to read the same status and
  // both succeed, leaving whichever wrote last — a cancelled job could be
  // resurrected to READY. Exactly one wins; the loser gets a 409. A later
  // sequential transition re-reads and is unaffected.
  const swapped = await prisma.printJob.updateMany({
    where: { id: job.id, status: job.status },
    data: { status: to, ...(to === 'CANCELLED' ? { completedAt: new Date() } : {}), ...(action === 'JOB_RETRIED' ? { error: null, progress: 0 } : {}) },
  });
  if (swapped.count === 0) {
    const now = await prisma.printJob.findUnique({ where: { id: job.id }, select: { status: true } });
    return res.status(409).json({ error: `Job is ${now?.status}; cannot ${action.toLowerCase().replace('job_', '')} it now` });
  }
  const updated = await prisma.printJob.findUnique({ where: { id: job.id }, include: { items: true } });
  if (itemStatus) {
    await prisma.printJobItem.updateMany({
      where: { jobId: job.id, status: { in: itemStatus.from } },
      data: { status: itemStatus.to, ...(itemStatus.to === 'QUEUED' ? { error: null } : {}) },
    });
  }
  await codesSvc.recordHistory(prisma, {
    action, printJobId: job.id, batchId: job.batchId, printerKey: job.printerKey,
    status: to, quantity: job.totalLabels, createdBy: actor(req),
  });
  return prisma.printJob.findUnique({ where: { id: job.id }, include: { items: true } });
}

router.post('/jobs/:id/cancel', h(async (req, res) => {
  const job = await jobTransition(req, res, {
    from: ['DRAFT', 'VALIDATING', 'QUEUED', 'PAUSED', 'READY', 'UNKNOWN', 'FAILED'],
    to: 'CANCELLED', action: 'JOB_CANCELLED', itemStatus: { from: ['QUEUED', 'READY'], to: 'CANCELLED' },
  });
  if (job) res.json({ job: codesSvc.serializeJob(job, { withItems: true }) });
}));

router.post('/jobs/:id/pause', h(async (req, res) => {
  const job = await jobTransition(req, res, {
    from: ['DRAFT', 'QUEUED', 'READY'], to: 'PAUSED', action: 'JOB_PAUSED',
  });
  if (job) res.json({ job: codesSvc.serializeJob(job, { withItems: true }) });
}));

router.post('/jobs/:id/resume', h(async (req, res) => {
  await ensureRecovered();
  const existing = await prisma.printJob.findUnique({ where: { id: Number(req.params.id) } });
  if (!existing) return res.status(404).json({ error: 'Print job not found' });
  const to = existing.output === 'bridge' ? 'QUEUED' : 'READY';
  let job = await jobTransition(req, res, { from: ['PAUSED'], to, action: 'JOB_RESUMED' });
  if (job && job.output === 'bridge' && job.status === 'QUEUED') job = await submitJobToBridge(job, actor(req));
  if (job) res.json({ job: codesSvc.serializeJob(job, { withItems: true }) });
}));

router.post('/jobs/:id/retry', h(async (req, res) => {
  await ensureRecovered();
  const existing = await prisma.printJob.findUnique({ where: { id: Number(req.params.id) } });
  if (!existing) return res.status(404).json({ error: 'Print job not found' });
  const to = existing.output === 'bridge' ? 'QUEUED' : 'READY';
  let job = await jobTransition(req, res, {
    from: ['FAILED', 'CANCELLED', 'UNKNOWN'], to, action: 'JOB_RETRIED',
    itemStatus: { from: ['FAILED', 'CANCELLED'], to: 'QUEUED' },
  });
  if (job && job.output === 'bridge' && job.status === 'QUEUED') job = await submitJobToBridge(job, actor(req));
  if (job) res.json({ job: codesSvc.serializeJob(job, { withItems: true }) });
}));

router.post('/jobs/:id/reprint', h(async (req, res) => {
  await ensureRecovered();
  const source = await prisma.printJob.findUnique({ where: { id: Number(req.params.id) }, include: { items: true } });
  if (!source) return res.status(404).json({ error: 'Print job not found' });
  const idempotencyKey = req.body?.idempotencyKey ? String(req.body.idempotencyKey).slice(0, 200) : null;
  if (idempotencyKey) {
    const existing = await prisma.printJob.findUnique({ where: { idempotencyKey }, include: { items: true } });
    if (existing) return res.json({ job: codesSvc.serializeJob(existing, { withItems: true }), created: false });
  }
  const output = ['pdf', 'browser', 'bridge'].includes(req.body?.output) ? req.body.output : source.output;
  const batch = codesSvc.batchId();
  const job = await prisma.printJob.create({
    data: {
      idempotencyKey, status: output === 'bridge' ? 'QUEUED' : 'READY', output,
      mode: req.body?.mode ? normalizeMode(req.body.mode) : source.mode,
      printerKey: req.body?.printerKey ? String(req.body.printerKey).slice(0, 200) : source.printerKey,
      templateId: source.templateId,
      layoutJson: req.body?.layout ? JSON.stringify(normalizeLayout(req.body.layout)) : source.layoutJson,
      batchId: batch, totalItems: source.totalItems, totalLabels: source.totalLabels,
      failedLabels: source.failedLabels, createdBy: actor(req),
      items: {
        create: source.items.map((i) => ({
          productId: i.productId, productCodeId: i.productCodeId, productName: i.productName,
          sku: i.sku, nfsCode: i.nfsCode, barcodeType: i.barcodeType, barcodeValue: i.barcodeValue,
          qrPayload: i.qrPayload, price: i.price, variantLabel: i.variantLabel, copies: i.copies,
          barcode: i.barcode, qr: i.qr,
          status: i.status === 'FAILED' ? 'FAILED' : 'QUEUED', error: i.status === 'FAILED' ? i.error : null,
        })),
      },
    },
    include: { items: true },
  });
  await codesSvc.recordHistory(prisma, {
    action: 'REPRINT', printJobId: job.id, batchId: batch, printerKey: job.printerKey,
    status: job.status, quantity: job.totalLabels, createdBy: actor(req), details: { sourceJobId: source.id },
  });
  let final = job;
  if (job.output === 'bridge' && job.status === 'QUEUED') final = await submitJobToBridge(job, actor(req));
  res.status(201).json({ job: codesSvc.serializeJob(final, { withItems: true }), created: true });
}));

// GET /api/codes/jobs/:id/pdf — stream the vector label PDF. Generating a
// PDF is not printing: history says PDF_GENERATED and the job stays READY
// (bridge jobs keep SUBMITTED), never COMPLETED.
router.get('/jobs/:id/pdf', h(async (req, res) => {
  await ensureRecovered();
  const job = await prisma.printJob.findUnique({ where: { id: Number(req.params.id) }, include: { items: true } });
  if (!job) return res.status(404).json({ error: 'Print job not found' });
  if (job.status === 'CANCELLED') return res.status(409).json({ error: 'Job is cancelled; retry or reprint it first' });
  if (job.status === 'PAUSED') return res.status(409).json({ error: 'Job is paused; resume it first' });
  if (job.totalLabels > MAX_LABELS_PER_JOB) return res.status(400).json({ error: `Job exceeds the ${MAX_LABELS_PER_JOB}-label cap` });
  const shop = await getSettings();
  const { doc, done, labelCount, failedLabels } = createLabelPdf({
    items: job.items, layout: codesSvc.safeJson(job.layoutJson, {}), mode: job.mode, symbol: shop?.currencySymbol || '',
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${pdfFilename()}"`);
  doc.pipe(res);
  await done;
  const keepStatus = ['SUBMITTED', 'COMPLETED', 'PROCESSING'].includes(job.status);
  // Conditional: a job cancelled/paused while the PDF rendered must not be
  // resurrected to READY by this completion write.
  await prisma.printJob.updateMany({
    where: { id: job.id, status: { notIn: ['CANCELLED', 'PAUSED'] } },
    data: {
      status: keepStatus ? job.status : 'READY',
      completedLabels: labelCount, failedLabels, progress: 100, error: null,
    },
  });
  const updated = await prisma.printJob.findUnique({ where: { id: job.id }, include: { items: true } });
  await codesSvc.recordHistory(prisma, {
    action: 'PDF_GENERATED', printJobId: job.id, batchId: job.batchId, printerKey: job.printerKey,
    status: updated.status, quantity: labelCount, createdBy: actor(req),
    details: { filename: pdfFilename(), failedLabels },
  });
  await recordJobItemHistory(updated, 'PDF_GENERATED', actor(req), updated.status);
}));

// POST /api/codes/calibration.pdf {layout}
router.post('/calibration.pdf', h(async (req, res) => {
  const { doc } = createCalibrationPdf(req.body?.layout || req.body || {});
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'attachment; filename="NFS_Codes_calibration.pdf"');
  doc.pipe(res);
  await new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  await codesSvc.recordHistory(prisma, { action: 'CALIBRATION_GENERATED', createdBy: actor(req) });
}));

// ---- Print bridge / printers -----------------------------------------------------
router.get('/bridge/status', h(async (req, res) => {
  res.json(await bridgeStatus(prisma));
}));

router.get('/printers', h(async (req, res) => {
  res.json(await listPrinters(prisma));
}));

router.put('/printers/:key', h(async (req, res) => {
  const key = String(req.params.key).slice(0, 200);
  const role = req.body?.role === undefined ? undefined : (req.body.role ? String(req.body.role).slice(0, 40) : null);
  const language = req.body?.language === undefined ? undefined : (req.body.language ? String(req.body.language).toLowerCase().slice(0, 20) : null);
  if (language && !['pdf', 'zpl', 'epl', 'tspl', 'escpos'].includes(language)) {
    return res.status(400).json({ error: 'language must be one of pdf, zpl, epl, tspl, escpos' });
  }
  const printer = await prisma.printer.upsert({
    where: { key },
    create: { key, name: String(req.body?.name || key).slice(0, 200), role: role ?? null, language: language ?? null },
    update: { ...(req.body?.name ? { name: String(req.body.name).slice(0, 200) } : {}), role, language },
  });
  res.json({
    printer: {
      id: printer.id, key: printer.key, name: printer.name, role: printer.role,
      language: printer.language, lastSeenAt: printer.lastSeenAt,
    },
  });
}));

router.post('/printers/test', h(async (req, res) => {
  const printerKey = String(req.body?.printerKey || '');
  if (!printerKey) return res.status(400).json({ error: 'printerKey is required' });
  const r = await bridgeFetch(prisma, '/test', { method: 'POST', body: { printerKey } });
  await codesSvc.recordHistory(prisma, {
    action: 'PRINTER_TEST', printerKey, status: r.ok ? 'SUBMITTED' : 'FAILED',
    createdBy: actor(req), details: { error: r.error || null },
  });
  if (!r.connected) return res.status(503).json({ connected: false, error: r.error });
  if (!r.ok) return res.status(502).json({ connected: true, error: r.error });
  res.json({ connected: true, ok: true, printerKey, bridge: r.data ?? null });
}));

router.post('/printers/sample', h(async (req, res) => {
  const printerKey = String(req.body?.printerKey || '');
  const kind = String(req.body?.kind || 'label');
  if (!printerKey) return res.status(400).json({ error: 'printerKey is required' });
  const printer = await prisma.printer.findUnique({ where: { key: printerKey } });
  if (!printer?.language) {
    return res.status(400).json({ error: `Printer ${printerKey} has no configured language; set one (pdf/zpl/epl/tspl/escpos) before sending a sample — raw printer languages are never guessed` });
  }
  const shop = await getSettings();
  const sampleProduct = { name: 'NFS Sample Label', barcode: 'NFS-001', nfsCode: 'NFS-001', sellingPrice: 100 };
  let payload;
  if (printer.language === 'zpl') payload = Buffer.from(buildZpl({ product: sampleProduct, symbol: shop?.currencySymbol || '', copies: 1, size: '50x30' }));
  else if (printer.language === 'epl') payload = Buffer.from(buildEpl({ product: sampleProduct, symbol: shop?.currencySymbol || '', copies: 1, size: '50x30' }));
  else if (printer.language === 'tspl') payload = Buffer.from('SIZE 50 mm,30 mm\nGAP 2 mm,0\nCLS\nTEXT 20,20,"3",0,1,1,"NFS Sample Label"\nBARCODE 20,60,"128",60,1,0,2,2,"NFS-001"\nPRINT 1\n');
  else if (printer.language === 'escpos') payload = Buffer.from('\x1b@NFS Sample Label\nNFS-001\n\n\n\x1dV\x00', 'binary');
  else {
    const { buffer } = await renderLabelPdfBuffer({
      items: [{ productName: 'NFS Sample Label', nfsCode: 'NFS-001', barcodeType: 'CODE128', barcodeValue: 'NFS-001', qrPayload: 'NFS-001', price: 100, copies: 1, barcode: true, qr: true, status: 'QUEUED' }],
      layout: { paper: 'roll', labelWidthMm: 50, labelHeightMm: 30, marginTopMm: 2, marginBottomMm: 2, marginLeftMm: 2, marginRightMm: 2, gapXMm: 0, gapYMm: 0, border: false },
      mode: 'both', symbol: shop?.currencySymbol || '',
    });
    payload = buffer;
  }
  if (printer.language === 'epl') {
    return res.status(400).json({ error: 'The print bridge does not send EPL raw (allowlist: escpos/zpl/tspl). Download the .epl file from the product row instead.' });
  }
  const r = await bridgeFetch(prisma, '/print', {
    method: 'POST',
    body: printer.language === 'pdf'
      ? { printerKey, kind: 'pdf', copies: 1, dataBase64: payload.toString('base64') }
      : { printerKey, kind: 'raw', language: printer.language, copies: 1, dataBase64: payload.toString('base64') },
  });
  await codesSvc.recordHistory(prisma, {
    action: 'PRINTER_SAMPLE', printerKey, status: r.ok ? 'SUBMITTED' : 'FAILED',
    createdBy: actor(req), details: { kind, format: printer.language, error: r.error || null },
  });
  if (!r.connected) return res.status(503).json({ connected: false, error: r.error });
  if (!r.ok) return res.status(502).json({ connected: true, error: r.error });
  res.json({ connected: true, ok: true, printerKey, kind, format: printer.language, bridge: r.data ?? null });
}));


// GET /api/codes/:id/label — printable HTML label page for one product's NFS
// code. Opens in a new tab so the admin can print (or Save as PDF) it.
router.get('/:id/label', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true, nfsCode: true, name: true, barcode: true } });
  if (!product || !product.nfsCode) return res.status(404).json({ error: 'Product not found or has no NFS code' });
  const shop = await getSettings();
  const html = await htmlLabelPage({
    nfsCode: product.nfsCode,
    barcode: product.barcode,
    name: product.name,
    symbol: shop?.currencySymbol || '',
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});

// GET /api/codes/:id/zpl — ZPL (and ?language=epl for EPL2) to send to a
// label printer or download.
router.get('/:id/zpl', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });
  const product = await prisma.product.findUnique({ where: { id } });
  if (!product || !product.nfsCode) return res.status(404).json({ error: 'Product not found or has no NFS code' });
  const shop = await getSettings();
  const epl = req.query.language === 'epl';
  const opts = {
    product: { ...product, nfsCode: product.nfsCode },
    symbol: shop?.currencySymbol || '',
    copies: Math.min(100, Math.max(1, Math.floor(Number(req.query.copies)) || 1)),
    size: String(req.query.size || ''),
  };
  // Swap the barcode payload for the NFS code so the label carries NFS too.
  const zpl = epl ? buildEpl(opts) : buildZpl(opts);
  res.type('text/plain; charset=utf-8').set('Content-Disposition', `attachment; filename="nfs-${product.nfsCode}.${epl ? 'epl' : 'zpl'}"`).send(zpl);
});

module.exports = router;
