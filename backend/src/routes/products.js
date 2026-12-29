const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requirePerm } = require('../middleware/auth');
const { notifyStockChange } = require('../lib/webhooks');
const { saveProductImage, fetchRemoteProductImage, readProductImage, NAME_RE: IMAGE_NAME_RE } = require('../lib/productImages');
const { lookupProducts } = require('../lib/productLookup');
const { importProducts, sampleCsv, COLUMNS } = require('../lib/bulkImport');
const { allocateNfsCode } = require('../lib/nfs');
const { bulkCreateProducts } = require('../lib/bulkEntry');
const { productFor } = require('../lib/serialize');
const { normalizeVariants, variantLabel } = require('../lib/variants');
const { rankProducts, parseScanPayload, tokensOf } = require('../lib/posSearch');

const router = express.Router();
router.use(requireAuth);

// NFS is an admin-only, permanent product identifier. Serialize it away for
// non-admins so it never leaks into cashier/customer-facing data. On create
// the server allocates it; it is never a client-supplied field.
const isAdminUser = (user) => user?.role === 'admin';
const withNfs = (user, product) => {
  // Compose with the upstream serializer so margin data (purchasePrice)
  // stays hidden from staff without inventory/reports rights.
  const base = productFor(user, product);
  if (isAdminUser(user)) return { ...base, nfsCode: product.nfsCode ?? null };
  const { nfsCode, ...rest } = base;
  return rest;
};

// No `.default()` here on purpose — see settings.js for why. `.default()`
// fires whenever a key is absent, which would make `productSchema.partial()`
// silently reset taxRate/discountValue/stock to 0 on any partial update
// that omits them (e.g. the Inventory "adjust stock" quick action, which
// only ever sends `{ stock }`). `createSchema` adds the defaults back for
// the POST (create) route, where every field really is required-or-defaulted.
const fields = {
  barcode: z.string().trim().min(1).max(64),
  // Optional key used only to link this product to an external system over
  // the External Stock API (see routes/external.js) — most products never
  // set this. Empty string normalizes to null (Prisma's unique index on a
  // nullable column allows any number of nulls, but not two empty strings).
  sku: z
    .string()
    .trim()
    .max(64)
    .optional()
    .or(z.literal(''))
    .transform((v) => (v ? v : null)),
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().max(80).optional().or(z.literal('')),
  hsn: z.string().trim().max(20).optional().or(z.literal('')),
  unit: z.string().trim().max(10).optional().or(z.literal('')),
  purchasePrice: z.number().min(0),
  sellingPrice: z.number().min(0),
  taxRate: z.number().min(0).max(100),
  // A standing per-product discount — either a percent (capped at 100) or a
  // flat currency amount (capped against sellingPrice, checked in the
  // route below since that needs both fields together, not just one).
  discountType: z.enum(['percent', 'amount']).nullish(),
  discountValue: z.number().min(0),
  stock: z.number().min(0).max(1_000_000),
  trackSerial: z.boolean(),
  warrantyMonths: z.number().int().min(0).max(240),
  reorderPoint: z.number().min(0).max(1_000_000),
  supplierId: z.number().int().positive().nullable(),
  // Photo: a PNG/JPEG/WebP data URL to set it, null to remove it. `imageUrl` is
  // the online-lookup suggestion (allow-listed hosts only, fetched server-side).
  image: z.string().max(1_200_000).nullable(),
  imageUrl: z.string().url().max(500),
};
const createSchema = z.object({
  ...fields,
  taxRate: fields.taxRate.default(0),
  discountValue: fields.discountValue.default(0),
  stock: fields.stock.default(0),
  trackSerial: fields.trackSerial.default(false),
  warrantyMonths: fields.warrantyMonths.default(0),
  reorderPoint: fields.reorderPoint.default(0),
  supplierId: fields.supplierId.default(null),
  image: fields.image.optional(),
  imageUrl: fields.imageUrl.optional(),
});
const updateSchema = z.object(fields).partial();

// Turns the transient `image` / `imageUrl` request fields into Product.imageFile.
// Mutates and returns `data`. Throws {status} on a bad upload.
async function applyImage(data) {
  const { image, imageUrl } = data;
  delete data.image;
  delete data.imageUrl;
  if (image === null) data.imageFile = null;
  else if (typeof image === 'string') data.imageFile = saveProductImage(image);
  else if (imageUrl) {
    const name = await fetchRemoteProductImage(imageUrl);
    if (name) data.imageFile = name;
  }
  return data;
}

// GET /api/products/image/:name — serves a stored product photo (content-hash
// names, so immutable and safe to cache in the signed-in browser).
function serveImage(req, res) {
  const buf = IMAGE_NAME_RE.test(req.params.name) ? readProductImage(req.params.name) : null;
  if (!buf) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.set('X-Content-Type-Options', 'nosniff');
  res.type(req.params.name.endsWith('.png') ? 'image/png' : req.params.name.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
  res.send(buf);
}

function normalizeDiscount(data) {
  // A discountType with no value (or vice versa) doesn't make sense —
  // treat "no type" as "no discount" regardless of what discountValue holds.
  if (!data.discountType) {
    if ('discountType' in data || 'discountValue' in data) {
      data.discountType = null;
      data.discountValue = 0;
    }
    return data;
  }
  if (data.discountType === 'percent' && data.discountValue > 100) {
    throw httpError('Percent discount cannot exceed 100', 400);
  }
  if (data.discountType === 'amount' && data.sellingPrice != null && data.discountValue > data.sellingPrice) {
    throw httpError('Flat discount cannot exceed the selling price', 400);
  }
  return data;
}


// ---- Variants (size / color / custom) -----------------------------------
// Optional per product. When a variants list is supplied it replaces the
// product's variant set: rows with an id are updated in place (so past
// invoice lines keep pointing at them), rows without are created, and
// existing rows missing from the list are deleted — refused with 409 if a
// past sale references them. Product.stock becomes the sum of variant
// stocks so every existing total/report stays correct.
async function syncVariants(tx, productId, rawList, fallbackStock) {
  const variants = normalizeVariants(rawList);
  const existing = await tx.productVariant.findMany({ where: { productId } });
  // Empty list on a product that never had variants is NOT "set stock to
  // the sum of nothing" — the product form always sends `variants: []`
  // for plain products, and overwriting stock with 0 here silently wiped
  // every stock create/edit from the Inventory page. Leave stock as the
  // create/update payload set it.
  if (variants.length === 0 && existing.length === 0) {
    return tx.product.findUnique({
      where: { id: productId },
      include: { variants: { orderBy: { id: 'asc' } } },
    });
  }
  const existingIds = new Set(existing.map((v) => v.id));
  const keepIds = new Set();
  for (const v of variants) {
    const { id, ...data } = v;
    if (id != null) {
      if (!existingIds.has(id)) {
        throw Object.assign(new Error('Variant does not belong to this product'), { status: 400 });
      }
      keepIds.add(id);
      await tx.productVariant.update({ where: { id }, data });
    } else {
      const created = await tx.productVariant.create({ data: { ...data, productId } });
      keepIds.add(created.id);
    }
  }
  for (const old of existing) {
    if (keepIds.has(old.id)) continue;
    const sold = await tx.invoiceItem.count({ where: { variantId: old.id } });
    if (sold > 0) {
      throw Object.assign(
        new Error(`Variant "${variantLabel(old)}" appears on past invoices and cannot be removed. Set its stock to 0 instead.`),
        { status: 409 }
      );
    }
    await tx.productVariant.delete({ where: { id: old.id } });
  }
  // Removing every variant: the product becomes plain again, so its stock
  // is the payload's stock field when supplied, else the previous variant
  // total (units don't vanish just because size/color tracking stopped).
  const totalStock =
    variants.length === 0
      ? (fallbackStock ?? existing.reduce((sum, v) => sum + v.stock, 0))
      : variants.reduce((sum, v) => sum + v.stock, 0);
  await tx.product.update({ where: { id: productId }, data: { stock: totalStock } });
  return tx.product.findUnique({
    where: { id: productId },
    include: { variants: { orderBy: { id: 'asc' } } },
  });
}

// Pulls the optional variants list out of a request body (validated later
// by normalizeVariants). Returns undefined when not supplied at all, so
// partial updates that omit it leave variants untouched.
function extractVariants(body) {
  if (!body || !('variants' in body)) return undefined;
  return body.variants;
}

// GET /api/products?q=search
router.get('/', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  // Inventory management: search name/barcode/category/NFS code/SKU and
  // variant size/color; optional low-stock filter and sorting.
  const searchWhere = q
    ? {
        OR: [
          { name: { contains: q } },
          { barcode: { contains: q } },
          { category: { contains: q } },
          { nfsCode: { contains: q.toUpperCase() } },
          { sku: { contains: q } },
          { variants: { some: { OR: [{ size: { contains: q } }, { color: { contains: q } }] } } },
        ],
      }
    : {};
  let where = searchWhere;
  if (['1', 'true'].includes(String(req.query.lowStock))) {
    const settings = await getSettings();
    where = { AND: [searchWhere, { stock: { lte: settings?.lowStockAlert ?? 5 } }] };
  }
  const sortMap = {
    newest: { id: 'desc' },
    name: { name: 'asc' },
    stockAsc: { stock: 'asc' },
    stockDesc: { stock: 'desc' },
    priceAsc: { sellingPrice: 'asc' },
    priceDesc: { sellingPrice: 'desc' },
  };
  const products = await prisma.product.findMany({
    where,
    orderBy: sortMap[String(req.query.sort)] || { name: 'asc' },
    take: Math.min(Number(req.query.limit) || 2000, 5000),
    skip: Math.max(Number(req.query.offset) || 0, 0),
  });
  // Variants fetched in chunks: a relation include over >~1000 products
  // exceeds SQLite's bound-variable limit (Prisma P2029 -> HTTP 500).
  const variantsByProduct = new Map(products.map((p) => [p.id, []]));
  for (let i = 0; i < products.length; i += 500) {
    const ids = products.slice(i, i + 500).map((p) => p.id);
    const variants = await prisma.productVariant.findMany({
      where: { productId: { in: ids } },
      orderBy: { id: 'asc' },
    });
    for (const v of variants) variantsByProduct.get(v.productId)?.push(v);
  }
  res.json(products.map((p) => withNfs(req.user, { ...p, variants: variantsByProduct.get(p.id) || [] })));
});

// GET /api/products/pos-search?q=&limit= — ranked POS product search.
// Exact barcode > SKU > NFS > product ID > exact name > name prefix >
// partial/multi-word > category/variant attribute > typo-tolerant.
// Candidate fetching is bounded: exact unique lookups first, contains
// queries take <=300 rows, the whole table is never loaded for a q search.
// Empty q returns frequent + recent suggestions from past invoice lines.
router.get('/pos-search', async (req, res) => {
  const q = (req.query.q || '').toString().trim().slice(0, 120);
  const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
  const include = { variants: { orderBy: { id: 'asc' } } };
  const serialize = (rows) =>
    rows.map(({ product, matchKind, variantId }) => ({
      ...withNfs(req.user, product),
      matchKind,
      ...(variantId ? { variantId } : {}),
    }));
  try {
    if (!q) {
      const [frequent, recent] = await Promise.all([
        prisma.invoiceItem.groupBy({
          by: ['productId'],
          _sum: { quantity: true },
          orderBy: { _sum: { quantity: 'desc' } },
          take: limit,
        }),
        prisma.invoiceItem.findMany({
          orderBy: { id: 'desc' },
          distinct: ['productId'],
          select: { productId: true },
          take: limit,
        }),
      ]);
      const order = [];
      for (const f of frequent) order.push({ id: f.productId, matchKind: 'frequent' });
      for (const r of recent) {
        if (!order.some((o) => o.id === r.productId)) order.push({ id: r.productId, matchKind: 'recent' });
      }
      const capped = order.slice(0, limit);
      const products = await prisma.product.findMany({ where: { id: { in: capped.map((o) => o.id) } }, include });
      const byId = new Map(products.map((p) => [p.id, p]));
      return res.json({
        results: serialize(capped.filter((o) => byId.has(o.id)).map((o) => ({ product: byId.get(o.id), matchKind: o.matchKind }))),
      });
    }

    const candidates = new Map();
    const addAll = (rows) => rows.forEach((p) => p && candidates.set(p.id, p));

    // Exact unique lookups (indexed).
    const exactQueries = [
      prisma.product.findUnique({ where: { barcode: q }, include }),
      prisma.product.findUnique({ where: { sku: q }, include }),
      prisma.product.findUnique({ where: { nfsCode: q.toUpperCase() }, include }),
      prisma.productVariant
        .findUnique({ where: { barcode: q }, include: { product: { include } } })
        .then((v) => v?.product ?? null),
    ];
    if (/^\d+$/.test(q)) exactQueries.push(prisma.product.findUnique({ where: { id: Number(q) }, include }));
    addAll(await Promise.all(exactQueries));

    // Bounded contains candidates: any token in any searchable field.
    const tokens = tokensOf(q).slice(0, 6);
    if (tokens.length > 0) {
      const fieldContains = (t) => [
        { name: { contains: t } },
        { category: { contains: t } },
        { sku: { contains: t } },
        { barcode: { contains: t } },
        { nfsCode: { contains: t.toUpperCase() } },
        {
          variants: {
            some: {
              OR: [
                { size: { contains: t } },
                { color: { contains: t } },
                { customName: { contains: t } },
                { customValue: { contains: t } },
                { barcode: { contains: t } },
              ],
            },
          },
        },
      ];
      addAll(
        await prisma.product.findMany({
          where: { OR: tokens.flatMap(fieldContains) },
          orderBy: { name: 'asc' },
          include,
          take: 300,
        })
      );
    }

    let ranked = rankProducts([...candidates.values()], q, { limit, allowTypo: false });
    const hasExact = ranked.some((r) => r.rank <= 4);
    if (!hasExact && ranked.length < limit && tokens.some((t) => t.length >= 3)) {
      // Typo tier, only when few results: bounded candidate fetch on name
      // fragments (first/last 2 chars of each token survive most typos).
      const fragments = [...new Set(tokens.filter((t) => t.length >= 3).flatMap((t) => [t.slice(0, 2), t.slice(-2)]))];
      const typoCandidates = await prisma.product.findMany({
        where: { OR: fragments.map((f) => ({ name: { contains: f } })) },
        orderBy: { name: 'asc' },
        include,
        take: 300,
      });
      addAll(typoCandidates);
      ranked = rankProducts([...candidates.values()], q, { limit, allowTypo: true });
    }
    res.json({ results: serialize(ranked) });
  } catch (err) {
    console.error('pos-search failed', err);
    res.status(500).json({ error: 'Search failed' });
  }
});

router.get('/low-stock', async (req, res) => {
  const settings = await getSettings();
  const threshold = settings?.lowStockAlert ?? 5;
  const products = await prisma.product.findMany({
    where: { stock: { lte: threshold } },
    orderBy: { stock: 'asc' },
    include: { variants: { orderBy: { id: 'asc' } } },
  });
  res.json({ threshold, products: products.map((p) => withNfs(req.user, p)) });
});

// GET /api/products/lookup?q=<name or barcode> — suggestions from free online
// product databases (Open Food/Beauty/Products Facts). Read-only: the user
// reviews a suggestion in the product form before anything is saved.
// `inCatalog` marks barcodes this shop already stocks.
const lookupLimiter = require('express-rate-limit')({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });
const { getSettings } = require('../lib/settings');
const { httpError } = require('../lib/http');
router.get('/lookup', requirePerm('inventory'), lookupLimiter, async (req, res) => {
  try {
    const out = await lookupProducts(req.query.q);
    const existing = await prisma.product.findMany({
      where: { barcode: { in: out.results.map((r) => r.barcode) } },
      select: { barcode: true },
    });
    const have = new Set(existing.map((p) => p.barcode));
    res.json({ ...out, results: out.results.map((r) => ({ ...r, inCatalog: have.has(r.barcode) })) });
  } catch (err) {
    if (!err.status) console.error('product lookup failed', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Product lookup failed' });
  }
});

router.get('/image/:name', serveImage);

// GET /api/products/barcode/:barcode — scanner lookup
router.get('/barcode/:barcode', async (req, res) => {
  const product = await prisma.product.findUnique({ where: { barcode: req.params.barcode }, include: { variants: { orderBy: { id: 'asc' } } } });
  if (!product) return res.status(404).json({ error: 'Product not found' });
  res.json(withNfs(req.user, product));
});

// ---- Bulk import (CSV / XLSX) -------------------------------------------
// GET  /api/products/import/sample.csv        — template with example rows
// POST /api/products/import?format=csv|xlsx&dry_run=1 — raw file as the body.
// dry_run previews every row's outcome without writing; without it the valid
// rows are imported in one all-or-nothing transaction.
router.get('/import/sample.csv', (req, res) => {
  res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="products-sample.csv"').send(sampleCsv());
});
router.get('/import/columns', (req, res) => res.json(COLUMNS));
router.post('/import', requirePerm('inventory'), express.raw({ type: () => true, limit: '8mb' }), async (req, res) => {
  const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: 'Send the file as the request body' });
  try {
    const report = await importProducts(req.body, format, { dryRun: ['1', 'true'].includes(String(req.query.dry_run)) });
    if (!report.dryRun && report.committed > 0) {
      const linked = await prisma.product.findMany({ where: { sku: { not: null } }, select: { sku: true, stock: true } });
      notifyStockChange(linked.map((p) => ({ sku: p.sku, stock: p.stock })));
    }
    res.json(report);
  } catch (err) {
    if (!err.status) console.error('bulk import failed', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Import failed — nothing was imported' });
  }
});

// GET /api/products/scan/:code — one lookup for whatever a scanner reads:
// barcode, external SKU, variant barcode, NFS code, or a QR payload carrying
// an NFS code / product reference. (IMEI / serial numbers are only ever
// entered at the moment of sale — they are not looked up here.)
router.get('/scan/:code', async (req, res) => {
  const code = String(req.params.code).trim();
  // 512: QR payloads (JSON / URL) are longer than a plain barcode.
  if (!code || code.length > 512) return res.status(400).json({ error: 'Invalid code' });
  const include = { variants: { orderBy: { id: 'asc' } } };
  let product = await prisma.product.findUnique({ where: { barcode: code }, include });
  if (!product) product = await prisma.product.findUnique({ where: { sku: code }, include });
  if (product) return res.json({ type: 'product', product: withNfs(req.user, product) });
  // Per-variant scan code (e.g. the label on one size/color).
  const variant = await prisma.productVariant.findUnique({ where: { barcode: code }, include: { product: { include } } });
  if (variant) {
    return res.json({
      type: 'product',
      product: withNfs(req.user, variant.product),
      variantId: variant.id,
      variantLabel: variantLabel(variant),
    });
  }
  // NFS code (case-insensitive) and QR payloads carrying an NFS code or a
  // product reference (JSON {"nfs":"NFS-001"}, URL ?nfs= / ?productId=).
  const ref = parseScanPayload(code);
  if (ref.nfsCode) product = await prisma.product.findUnique({ where: { nfsCode: ref.nfsCode }, include });
  if (!product && ref.productId) product = await prisma.product.findUnique({ where: { id: ref.productId }, include });
  if (product) return res.json({ type: 'product', product: withNfs(req.user, product) });

  res.status(404).json({ error: 'Nothing matches that code' });
});

// ---- Fast Bulk Product Entry ---------------------------------------------
// POST /api/products/bulk { rows: [...], batchKey } — hundreds of items in
// hand (no barcode needed) saved in one batch; size/color rows of one item
// merge into variants; NFS codes allocated sequentially; invalid rows are
// reported per row, valid rows commit in one transaction; batchKey makes a
// retried save idempotent. Same inventory permission as single create.
router.post('/bulk', requirePerm('inventory'), async (req, res) => {
  try {
    const result = await bulkCreateProducts(req.body?.rows, { batchKey: req.body?.batchKey });
    // NFS codes are admin-only identifiers: strip them for non-admins.
    if (!isAdminUser(req.user)) {
      result.products = result.products.map(({ nfsCode, ...rest }) => rest);
      result.nfsRange = null;
    }
    res.status(result.created > 0 ? 201 : 200).json(result);
  } catch (err) {
    if (!err.status) console.error('bulk entry failed', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Bulk save failed — nothing was saved' });
  }
});

// PATCH /api/products/bulk-edit { ids, category?, sellingPrice?,
// purchasePrice?, stock? } — bulk edit selected inventory rows. Stock is
// only set on plain products; variant products are reported as skipped
// (adjust per size/color instead), never silently desynced.
router.patch('/bulk-edit', requirePerm('inventory'), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  if (ids.length === 0) return res.status(400).json({ error: 'Select at least one product' });
  if (ids.length > 1000) return res.status(413).json({ error: 'Too many products selected (max 1000)' });
  const data = {};
  if (typeof req.body.category === 'string') data.category = req.body.category.trim().slice(0, 80) || null;
  for (const field of ['sellingPrice', 'purchasePrice']) {
    if (req.body[field] != null && req.body[field] !== '') {
      const n = Number(req.body[field]);
      if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: `${field} must be 0 or more` });
      data[field] = n;
    }
  }
  let stock = null;
  if (req.body.stock != null && req.body.stock !== '') {
    stock = Number(req.body.stock);
    if (!Number.isFinite(stock) || stock < 0 || stock > 1_000_000)
      return res.status(400).json({ error: 'Stock must be between 0 and 1,000,000' });
  }
  if (Object.keys(data).length === 0 && stock == null) return res.status(400).json({ error: 'Nothing to change' });
  try {
    const skipped = [];
    let updated = 0;
    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const variantCount = await tx.productVariant.count({ where: { productId: id } });
        const patch = { ...data };
        if (stock != null) {
          if (variantCount > 0) skipped.push({ id, reason: 'Has size/color variants — adjust stock per variant' });
          else patch.stock = stock;
        }
        if (Object.keys(patch).length === 0) continue;
        try {
          await tx.product.update({ where: { id }, data: patch });
          updated++;
        } catch (err) {
          if (err.code === 'P2025') skipped.push({ id, reason: 'Product not found' });
          else throw err;
        }
      }
    });
    res.json({ updated, skipped });
  } catch (err) {
    console.error('bulk edit failed', err);
    res.status(500).json({ error: 'Bulk edit failed' });
  }
});

router.post('/', requirePerm('inventory'), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const existing = await prisma.product.findUnique({ where: { barcode: parsed.data.barcode } });
  if (existing) return res.status(409).json({ error: 'Barcode already exists', product: withNfs(req.user, existing) });
  if (parsed.data.sku) {
    const existingSku = await prisma.product.findUnique({ where: { sku: parsed.data.sku } });
    if (existingSku) return res.status(409).json({ error: 'SKU already linked to another product', product: withNfs(req.user, existingSku) });
  }

  let data;
  try {
    data = await applyImage(normalizeDiscount(parsed.data));
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
  // Permanent NFS identifier, allocated server-side and never reused.
  // An admin may instead consume a code reserved from the Codes page QR
  // (pre-printed label): it must exist, be unused, and the caller must be
  // admin — NFS codes are admin-only, so a cashier supplying one is refused
  // rather than silently ignored.
  const reservedCode =
    typeof req.body?.reservedNfsCode === 'string' && req.body.reservedNfsCode.trim()
      ? req.body.reservedNfsCode.trim().toUpperCase()
      : null;
  if (reservedCode && !isAdminUser(req.user)) {
    return res.status(403).json({ error: 'Only an admin can use a reserved NFS code' });
  }
  const rawVariants = extractVariants(req.body);
  try {
    const product = await prisma.$transaction(async (tx) => {
      if (reservedCode) {
        const reserved = await tx.reservedNfsCode.findUnique({ where: { code: reservedCode } });
        if (!reserved) {
          throw Object.assign(new Error(`Reserved NFS code ${reservedCode} not found — generate one from the Codes page`), { status: 400 });
        }
        if (reserved.usedByProductId) {
          throw Object.assign(new Error(`Reserved NFS code ${reservedCode} was already used`), { status: 409 });
        }
        data.nfsCode = reservedCode;
      } else {
        data.nfsCode = await allocateNfsCode(tx);
      }
      const created = await tx.product.create({ data });
      if (reservedCode) {
        await tx.reservedNfsCode.update({
          where: { code: reservedCode },
          data: { usedByProductId: created.id, usedAt: new Date() },
        });
      }
      if (rawVariants !== undefined) return syncVariants(tx, created.id, rawVariants, data.stock);
      return tx.product.findUnique({ where: { id: created.id }, include: { variants: true } });
    });
    res.status(201).json(withNfs(req.user, product));
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'A variant barcode is already in use' });
    res.status(err.status || 500).json({ error: err.message || 'Could not create product' });
  }
});

router.put('/:id', requirePerm('inventory'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  let data;
  try {
    data = await applyImage(normalizeDiscount(parsed.data));
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
  const rawVariants = extractVariants(req.body);
  // A stock-only update (Inventory "adjust stock") on a variant product
  // would desync Product.stock from the variant stocks the POS actually
  // sells against, and the next variant save would silently overwrite it.
  // Refuse with a clear message; adjust per variant instead.
  if (rawVariants === undefined && 'stock' in data) {
    const variantCount = await prisma.productVariant.count({ where: { productId: id } });
    if (variantCount > 0) {
      return res.status(409).json({
        error: 'This product has size/color variants — adjust stock per variant, not as a single total',
      });
    }
  }
  try {
    const product = await prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { id }, data });
      if (rawVariants !== undefined) return syncVariants(tx, id, rawVariants, data.stock);
      return tx.product.findUnique({ where: { id }, include: { variants: { orderBy: { id: 'asc' } } } });
    });
    if ('stock' in data && product.sku) {
      notifyStockChange([{ sku: product.sku, stock: product.stock }]);
    }
    res.json(withNfs(req.user, product));
  } catch (err) {
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'SKU or variant barcode already in use' });
    }
    if (err.code === 'P2025') return res.status(404).json({ error: 'Product not found' });
    res.status(err.status || 500).json({ error: err.message || 'Could not update product' });
  }
});

router.delete('/:id', requirePerm('inventory'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });
  try {
    await prisma.product.delete({ where: { id } });
    res.status(204).end();
  } catch (err) {
    if (err.code === 'P2003') {
      return res
        .status(409)
        .json({ error: 'This product appears on past invoices and cannot be deleted. Set its stock to 0 instead.' });
    }
    res.status(404).json({ error: 'Product not found' });
  }
});

module.exports = router;
