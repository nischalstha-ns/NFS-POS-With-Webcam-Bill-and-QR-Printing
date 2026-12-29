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
const { recordMovement, lowStockRows, reorderSuggestion, countDiscrepancy } = require('../lib/stockMovements');
const { generateForStockIncrease, transitionUnits, normalizeUnitCode, SELLABLE } = require('../lib/unitCodes');
const { parsePagination, pageEnvelope, setPageHeaders, parseIds } = require('../lib/pagination');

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
  lowStockThreshold: z.number().min(0).max(1_000_000).nullable(),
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
  lowStockThreshold: fields.lowStockThreshold.default(null),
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
async function syncVariants(tx, productId, rawList, fallbackStock, ctx = {}) {
  const variants = normalizeVariants(rawList);
  const existing = await tx.productVariant.findMany({ where: { productId } });
  // Empty list on a product that never had variants is NOT "set stock to
  // the sum of nothing" — the product form always sends `variants: []`
  // for plain products, and overwriting stock with 0 here silently wiped
  // every stock create/edit from the Inventory page. Leave stock as the
  // create/update payload set it.
  if (variants.length === 0 && existing.length === 0) {
    // Plain product edited through the form (which always sends
    // variants: []): a stock change here is a manual adjustment.
    if (fallbackStock != null && ctx.previousStock != null && fallbackStock !== ctx.previousStock) {
      const row = await tx.product.findUnique({ where: { id: productId }, select: { name: true } });
      await recordMovement(tx, {
        productId, productName: row?.name, type: ctx.movementType || 'MANUAL_ADJUST',
        previousStock: ctx.previousStock, newStock: fallbackStock,
        reason: ctx.reason || 'Manual stock adjustment',
        referenceType: 'PRODUCT', referenceId: productId, user: ctx.user,
      });
    }
    if (fallbackStock != null && ctx.previousStock != null && fallbackStock > ctx.previousStock) {
      const prod = await tx.product.findUnique({ where: { id: productId } });
      await generateForStockIncrease(tx, { product: prod, addedQty: fallbackStock - ctx.previousStock, createdBy: ctx.user?.name || null });
    }
    return tx.product.findUnique({
      where: { id: productId },
      include: { variants: { orderBy: { id: 'asc' } } },
    });
  }
  const existingIds = new Set(existing.map((v) => v.id));
  const existingById = new Map(existing.map((v) => [v.id, v]));
  const productRow = await tx.product.findUnique({ where: { id: productId }, select: { name: true, stock: true } });
  // Running product total so each variant movement shows true previous/new.
  let runningTotal = existing.length ? existing.reduce((sum, v) => sum + v.stock, 0) : (productRow?.stock ?? 0);
  const keepIds = new Set();
  for (const v of variants) {
    const { id, ...data } = v;
    if (id != null) {
      if (!existingIds.has(id)) {
        throw Object.assign(new Error('Variant does not belong to this product'), { status: 400 });
      }
      keepIds.add(id);
      const before = existingById.get(id);
      await tx.productVariant.update({ where: { id }, data });
      if (data.stock > before.stock) {
        const prod = await tx.product.findUnique({ where: { id: productId } });
        await generateForStockIncrease(tx, { product: prod, variantId: id, addedQty: data.stock - before.stock, createdBy: ctx.user?.name || null });
      }
      const prevTotal = runningTotal;
      runningTotal += data.stock - before.stock;
      await recordMovement(tx, {
        productId, productName: productRow?.name, variantId: id, variantLabel: variantLabel(data),
        type: ctx.movementType || 'VARIANT_EDIT',
        previousStock: prevTotal, newStock: runningTotal,
        previousVariantStock: before.stock, newVariantStock: data.stock,
        reason: ctx.reason || 'Variant stock edited', referenceType: 'PRODUCT', referenceId: productId,
        user: ctx.user,
      });
    } else {
      const created = await tx.productVariant.create({ data: { ...data, productId } });
      keepIds.add(created.id);
      if (data.stock > 0) {
        const prod = await tx.product.findUnique({ where: { id: productId } });
        await generateForStockIncrease(tx, { product: prod, variantId: created.id, addedQty: data.stock, createdBy: ctx.user?.name || null });
      }
      const prevTotal = runningTotal;
      runningTotal += data.stock;
      await recordMovement(tx, {
        productId, productName: productRow?.name, variantId: created.id, variantLabel: variantLabel(data),
        type: ctx.movementType || 'VARIANT_EDIT',
        previousStock: prevTotal, newStock: runningTotal,
        previousVariantStock: 0, newVariantStock: data.stock,
        reason: ctx.reason || 'Variant added', referenceType: 'PRODUCT', referenceId: productId,
        user: ctx.user,
      });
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
    const prevTotal = runningTotal;
    runningTotal -= old.stock;
    await recordMovement(tx, {
      productId, productName: productRow?.name, variantId: old.id, variantLabel: variantLabel(old),
      type: ctx.movementType || 'VARIANT_EDIT',
      previousStock: prevTotal, newStock: runningTotal,
      previousVariantStock: old.stock, newVariantStock: 0,
      reason: ctx.reason || 'Variant removed', referenceType: 'PRODUCT', referenceId: productId,
      user: ctx.user,
    });
  }
  // Removing every variant: the product becomes plain again, so its stock
  // is the payload's stock field when supplied, else the previous variant
  // total (units don't vanish just because size/color tracking stopped).
  const totalStock =
    variants.length === 0
      ? (fallbackStock ?? existing.reduce((sum, v) => sum + v.stock, 0))
      : variants.reduce((sum, v) => sum + v.stock, 0);
  if (totalStock !== runningTotal) {
    await recordMovement(tx, {
      productId, productName: productRow?.name, type: ctx.movementType || 'MANUAL_ADJUST',
      previousStock: runningTotal, newStock: totalStock,
      reason: ctx.reason || 'Stock set when variant tracking changed',
      referenceType: 'PRODUCT', referenceId: productId, user: ctx.user,
    });
  }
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

// GET /api/products?q=&category=&inStock=1&lowStock=1&ids=1,2&sort=&page=&limit=
// Server-side search/filter/sort + pagination (audit 66 HIGH: the old
// limit=2000 grid silently hid product 2001+). With ?page= the reply is
// { items, total, page, limit, hasMore, totalPages }; without it legacy
// callers keep the bare array (limit default 2000, max 5000) plus
// X-Total-Count / X-Truncated headers so a cap is never silent.
router.get('/', async (req, res) => {
  const q = (req.query.q || '').toString().trim().slice(0, 120);
  // Every query token must match somewhere (name/barcode/category/NFS/
  // SKU/variant size/color/custom/barcode), mirroring the POS grid rule.
  const tokenWhere = (t) => ({
    OR: [
      { name: { contains: t } },
      { barcode: { contains: t } },
      { category: { contains: t } },
      { nfsCode: { contains: t.toUpperCase() } },
      { sku: { contains: t } },
      { variants: { some: { OR: [{ size: { contains: t } }, { color: { contains: t } }, { customName: { contains: t } }, { customValue: { contains: t } }, { barcode: { contains: t } }] } } },
    ],
  });
  const and = q.split(/\s+/).filter(Boolean).slice(0, 6).map(tokenWhere);
  const category = (req.query.category || '').toString().trim().slice(0, 80);
  if (category) and.push({ category });
  if (['1', 'true'].includes(String(req.query.inStock))) and.push({ stock: { gt: 0 } });
  const ids = parseIds(req.query.ids);
  if (ids) and.push({ id: { in: ids } });
  const where = and.length ? { AND: and } : {};

  const sortMap = {
    newest: [{ id: 'desc' }],
    name: [{ name: 'asc' }, { id: 'asc' }],
    stockAsc: [{ stock: 'asc' }, { id: 'asc' }],
    stockDesc: [{ stock: 'desc' }, { id: 'asc' }],
    priceAsc: [{ sellingPrice: 'asc' }, { id: 'asc' }],
    priceDesc: [{ sellingPrice: 'desc' }, { id: 'asc' }],
  };
  // ids= with no explicit sort keeps the caller's id order (favorites /
  // recently / frequently tabs rank by their id list, not by name).
  const preserveIdOrder = Boolean(ids) && !req.query.sort;
  const orderBy = sortMap[String(req.query.sort)] || [{ name: 'asc' }, { id: 'asc' }];

  const pg = parsePagination(req.query, { defaultLimit: 48, maxLimit: 200 });
  const legacyLimit = Math.min(Math.max(Number(req.query.limit) || 2000, 1), 5000);
  const legacyOffset = Math.max(Number(req.query.offset) || 0, 0);
  const take = pg.paginated ? pg.limit : legacyLimit;
  const skip = pg.paginated ? pg.offset : legacyOffset;

  const lowStock = ['1', 'true'].includes(String(req.query.lowStock));
  let pageIds;
  let total;
  if (lowStock || preserveIdOrder) {
    // Low-stock compares stock to a per-product threshold (no column-vs-
    // column filter in Prisma) and id-order lives in the caller, so page
    // over a lightweight id scan, then fetch only the page in full.
    // Filtering happens BEFORE paging — the old code filtered after
    // take, which could hide low-stock rows past the cap entirely.
    const light = await prisma.product.findMany({
      where,
      orderBy,
      select: { id: true, stock: true, lowStockThreshold: true },
    });
    let ordered = light;
    if (lowStock) {
      const settings = (await getSettings()) || {};
      const { isLowStock } = require('../lib/stockMovements');
      ordered = ordered.filter((p) => isLowStock(p, settings));
    }
    if (preserveIdOrder) {
      const rank = new Map(ids.map((id, i) => [id, i]));
      ordered = [...ordered].sort((a, b) => rank.get(a.id) - rank.get(b.id));
    }
    total = ordered.length;
    pageIds = ordered.slice(skip, skip + take).map((p) => p.id);
  } else {
    total = await prisma.product.count({ where });
    const page = await prisma.product.findMany({ where, orderBy, take, skip, select: { id: true } });
    pageIds = page.map((p) => p.id);
  }

  const found = pageIds.length
    ? await prisma.product.findMany({ where: { id: { in: pageIds } } })
    : [];
  const byId = new Map(found.map((p) => [p.id, p]));
  const products = pageIds.map((id) => byId.get(id)).filter(Boolean);
  // Variants fetched in chunks: a relation include over >~1000 products
  // exceeds SQLite's bound-variable limit (Prisma P2029 -> HTTP 500).
  const variantsByProduct = new Map(products.map((p) => [p.id, []]));
  for (let i = 0; i < products.length; i += 500) {
    const chunk = products.slice(i, i + 500).map((p) => p.id);
    const variants = await prisma.productVariant.findMany({
      where: { productId: { in: chunk } },
      orderBy: { id: 'asc' },
    });
    for (const v of variants) variantsByProduct.get(v.productId)?.push(v);
  }
  const rows = products.map((p) => withNfs(req.user, { ...p, variants: variantsByProduct.get(p.id) || [] }));
  setPageHeaders(res, { total, returned: rows.length, offset: skip });
  if (pg.paginated) return res.json(pageEnvelope(rows, total, pg));
  return res.json(rows);
});

// GET /api/products/categories — every distinct category in the catalog,
// so POS category chips / product-form suggestions never depend on how
// many product rows happen to be loaded.
router.get('/categories', async (req, res) => {
  const groups = await prisma.product.groupBy({
    by: ['category'],
    where: { category: { not: null } },
    orderBy: { category: 'asc' },
  });
  const seen = new Map();
  for (const g of groups) {
    const c = (g.category || '').trim();
    if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  }
  res.json({ categories: [...seen.values()].sort((a, b) => a.localeCompare(b)) });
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
  // Superset fetch (per-product/variant thresholds may exceed the shop
  // default), refined by lowStockRows. Bounded for very large catalogs.
  const products = await prisma.product.findMany({
    orderBy: { stock: 'asc' },
    take: 5000,
    include: { variants: { orderBy: { id: 'asc' } } },
  });
  const rows = lowStockRows(products, settings);
  const lowIds = new Set(rows.map((r) => r.productId));
  res.json({
    threshold,
    rows,
    count: rows.length,
    products: products.filter((p) => lowIds.has(p.id)).map((p) => withNfs(req.user, p)),
  });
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
  // Unique per-piece QR (NFS-001-0007): pins product + variant + unit.
  const unit = await prisma.unitCode.findUnique({
    where: { code: normalizeUnitCode(code) },
    include: { product: { include }, variant: true },
  });
  if (unit) {
    if (unit.status === 'SOLD') return res.status(409).json({ error: `Unit QR ${unit.code} is already sold`, code: 'UNIT_SOLD', unitCode: unit.code });
    if (unit.status === 'DAMAGED') return res.status(409).json({ error: `Unit QR ${unit.code} is damaged and cannot be sold`, code: 'UNIT_DAMAGED', unitCode: unit.code });
    return res.json({
      type: 'product', product: withNfs(req.user, unit.product),
      variantId: unit.variantId ?? undefined,
      variantLabel: unit.variant ? variantLabel(unit.variant) : undefined,
      unitCode: unit.code, unitStatus: unit.status,
    });
  }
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
          const before = patch.stock != null ? await tx.product.findUnique({ where: { id }, select: { name: true, stock: true } }) : null;
          await tx.product.update({ where: { id }, data: patch });
          if (before && patch.stock > before.stock) {
            const prod = await tx.product.findUnique({ where: { id } });
            await generateForStockIncrease(tx, { product: prod, addedQty: patch.stock - before.stock, createdBy: req.user?.name || null });
          }
          if (before && before.stock !== patch.stock) {
            await recordMovement(tx, {
              productId: id, productName: before.name, type: 'MANUAL_ADJUST',
              previousStock: before.stock, newStock: patch.stock, reason: 'Bulk edit',
              referenceType: 'PRODUCT', referenceId: id, user: req.user,
            });
          }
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
      if (rawVariants !== undefined && rawVariants.length > 0) {
        return syncVariants(tx, created.id, rawVariants, data.stock, { user: req.user, movementType: 'OPENING', reason: 'Opening stock (new product)' });
      }
      if (created.stock > 0) {
        await generateForStockIncrease(tx, { product: created, addedQty: created.stock, createdBy: req.user?.name || null });
        await recordMovement(tx, {
          productId: created.id, productName: created.name, type: 'OPENING',
          previousStock: 0, newStock: created.stock, reason: 'Opening stock (new product)',
          referenceType: 'PRODUCT', referenceId: created.id, user: req.user,
        });
      }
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
      const before = await tx.product.findUnique({ where: { id } });
      if (!before) throw Object.assign(new Error('Product not found'), { status: 404 });
      await tx.product.update({ where: { id }, data });
      if (rawVariants !== undefined) {
        return syncVariants(tx, id, rawVariants, data.stock, { user: req.user, previousStock: before.stock, reason: typeof req.body?.stockReason === 'string' && req.body.stockReason.trim() ? req.body.stockReason.trim().slice(0, 300) : undefined });
      }
      if ('stock' in data && data.stock > before.stock) {
        const prod = await tx.product.findUnique({ where: { id } });
        await generateForStockIncrease(tx, { product: prod, addedQty: data.stock - before.stock, createdBy: req.user?.name || null });
      }
      if ('stock' in data && data.stock !== before.stock) {
        await recordMovement(tx, {
          productId: id, productName: before.name, type: 'MANUAL_ADJUST',
          previousStock: before.stock, newStock: data.stock,
          reason: typeof req.body?.stockReason === 'string' && req.body.stockReason.trim()
            ? req.body.stockReason.trim().slice(0, 300) : 'Manual stock adjustment',
          referenceType: 'PRODUCT', referenceId: id, user: req.user,
        });
      }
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


// ---- Inventory operations: movements / damaged / counts / reorder -------
// (INV-002..005, FEATURE-003). Reads need inventory perm where they expose
// cost-adjacent history; writes always need it. Count completion is the
// authorized adjustment step and is admin-only.

const wrapInv = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Request failed' });
  }
};
const invId = (req, name = 'id') => {
  const id = Number(req.params[name]);
  if (!Number.isInteger(id) || id <= 0) throw httpError('Invalid id', 400);
  return id;
};

// GET /api/products/movements?productId=&type=&from=&to=&limit=&offset=
router.get('/movements', requirePerm('inventory'), wrapInv(async (req, res) => {
  const where = {};
  if (req.query.productId) where.productId = Number(req.query.productId) || -1;
  if (req.query.type) where.type = String(req.query.type).toUpperCase();
  if (req.query.from || req.query.to) {
    where.createdAt = {};
    if (req.query.from) where.createdAt.gte = new Date(String(req.query.from));
    if (req.query.to) where.createdAt.lte = new Date(String(req.query.to));
  }
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const [movements, total] = await Promise.all([
    prisma.stockMovement.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit, skip: offset }),
    prisma.stockMovement.count({ where }),
  ]);
  res.json({ movements, total, limit, offset });
}));

// PUT /api/products/:id/low-stock-threshold { threshold: number|null, variantId? }
router.put('/:id/low-stock-threshold', requirePerm('inventory'), wrapInv(async (req, res) => {
  const id = invId(req);
  const threshold = req.body?.threshold == null || req.body.threshold === '' ? null : Number(req.body.threshold);
  if (threshold != null && (!Number.isFinite(threshold) || threshold < 0 || threshold > 1_000_000)) {
    throw httpError('Threshold must be 0 or more, or empty for the shop default', 400);
  }
  if (req.body?.variantId) {
    const variant = await prisma.productVariant.findFirst({ where: { id: Number(req.body.variantId), productId: id } });
    if (!variant) throw httpError('Variant not found on this product', 404);
    const updated = await prisma.productVariant.update({ where: { id: variant.id }, data: { lowStockThreshold: threshold } });
    return res.json({ productId: id, variantId: updated.id, lowStockThreshold: updated.lowStockThreshold });
  }
  const product = await prisma.product.update({ where: { id }, data: { lowStockThreshold: threshold } })
    .catch((e) => { if (e.code === 'P2025') throw httpError('Product not found', 404); throw e; });
  res.json({ productId: id, lowStockThreshold: product.lowStockThreshold });
}));

// GET /api/products/damaged — everything held aside as damaged/unsellable.
router.get('/damaged', requirePerm('inventory'), wrapInv(async (req, res) => {
  const products = await prisma.product.findMany({
    where: { OR: [{ damagedStock: { gt: 0 } }, { variants: { some: { damagedStock: { gt: 0 } } } }] },
    include: { variants: { orderBy: { id: 'asc' } } },
    orderBy: { name: 'asc' }, take: 1000,
  });
  const rows = [];
  for (const p of products) {
    // Variant products: damaged units live on the variant rows (product
    // total mirrors them) — listing both would double-count.
    if (p.variants.length === 0 && p.damagedStock > 0) rows.push({ productId: p.id, name: p.name, variantId: null, variantLabel: null, damagedStock: p.damagedStock, stock: p.stock, valueAtCost: Math.round(p.damagedStock * p.purchasePrice * 100) / 100 });
    for (const v of p.variants) {
      if (v.damagedStock > 0) rows.push({ productId: p.id, name: p.name, variantId: v.id, variantLabel: variantLabel(v), damagedStock: v.damagedStock, stock: v.stock, valueAtCost: Math.round(v.damagedStock * p.purchasePrice * 100) / 100 });
    }
  }
  res.json({ rows, totalUnits: rows.reduce((s, r) => s + r.damagedStock, 0), totalValueAtCost: Math.round(rows.reduce((s, r) => s + r.valueAtCost, 0) * 100) / 100 });
}));

// POST /api/products/:id/damage { action: mark|restore|writeoff, quantity, variantId?, reason? }
// mark: sellable -> damaged. restore: damaged -> sellable. writeoff: damaged -> gone (admin).
router.post('/:id/damage', requirePerm('inventory'), wrapInv(async (req, res) => {
  const id = invId(req);
  const action = String(req.body?.action || 'mark');
  const quantity = Number(req.body?.quantity);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';
  if (!['mark', 'restore', 'writeoff'].includes(action)) throw httpError('action must be mark, restore or writeoff', 400);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) throw httpError('Quantity must be above 0', 400);
  if (action === 'writeoff' && req.user.role !== 'admin') throw httpError('Only an admin can write off damaged stock', 403);
  if ((action === 'mark' || action === 'writeoff') && !reason) throw httpError('A reason is required (e.g. broken, expired, torn)', 400);
  const result = await prisma.$transaction(async (tx) => {
    const product = await tx.product.findUnique({ where: { id }, include: { variants: true } });
    if (!product) throw httpError('Product not found', 404);
    let variant = null;
    if (product.variants.length > 0) {
      if (!req.body?.variantId) throw httpError('This product has variants — pick the damaged variant', 400);
      variant = product.variants.find((v) => v.id === Number(req.body.variantId));
      if (!variant) throw httpError('Variant not found on this product', 404);
    } else if (req.body?.variantId) throw httpError('This product has no variants', 400);
    const sellable = variant ? variant.stock : product.stock;
    const damaged = variant ? variant.damagedStock : product.damagedStock;
    let sellableDelta = 0; let damagedDelta = 0; let type;
    if (action === 'mark') {
      if (quantity > sellable + 1e-9) throw httpError(`Only ${sellable} sellable — cannot mark ${quantity} damaged`, 409);
      sellableDelta = -quantity; damagedDelta = quantity; type = 'DAMAGE';
    } else if (action === 'restore') {
      if (quantity > damaged + 1e-9) throw httpError(`Only ${damaged} damaged — cannot restore ${quantity}`, 409);
      sellableDelta = quantity; damagedDelta = -quantity; type = 'DAMAGE_RESTORE';
    } else {
      if (quantity > damaged + 1e-9) throw httpError(`Only ${damaged} damaged — cannot write off ${quantity}`, 409);
      damagedDelta = -quantity; type = 'DAMAGE_WRITEOFF';
    }
    // Product totals always move with the variant so reports stay correct.
    const updatedProduct = await tx.product.update({
      where: { id },
      data: { stock: product.stock + sellableDelta, damagedStock: product.damagedStock + damagedDelta },
    });
    let updatedVariant = null;
    if (variant) {
      updatedVariant = await tx.productVariant.update({
        where: { id: variant.id },
        data: { stock: variant.stock + sellableDelta, damagedStock: variant.damagedStock + damagedDelta },
      });
    }
    if (action === 'mark') {
      await transitionUnits(tx, { productId: id, variantId: variant?.id ?? null, quantity, from: SELLABLE, to: 'DAMAGED' });
    } else if (action === 'restore') {
      await transitionUnits(tx, { productId: id, variantId: variant?.id ?? null, quantity, from: ['DAMAGED'], to: 'RETURNED' });
    }
    await recordMovement(tx, {
      productId: id, productName: product.name,
      variantId: variant?.id ?? null, variantLabel: variant ? variantLabel(variant) : null,
      type, previousStock: product.stock, newStock: updatedProduct.stock,
      previousVariantStock: variant ? variant.stock : null,
      newVariantStock: updatedVariant ? updatedVariant.stock : null,
      damagedDelta, reason: reason || (action === 'restore' ? 'Damaged stock restored to sellable' : null),
      referenceType: 'PRODUCT', referenceId: id, user: req.user,
    });
    return { product: updatedProduct, variant: updatedVariant };
  });
  res.json({ productId: id, stock: result.product.stock, damagedStock: result.product.damagedStock, variant: result.variant });
}));

// GET /api/products/reorder-suggestions?windowDays=30&coverDays=14
// Velocity-aware reorder list (FEATURE-003); purchasing/reorder keeps the
// classic reorder-point grouping for purchase orders.
router.get('/reorder-suggestions', requirePerm('inventory'), wrapInv(async (req, res) => {
  const windowDays = Math.min(180, Math.max(1, Number(req.query.windowDays) || 30));
  const coverDays = Math.min(90, Math.max(1, Number(req.query.coverDays) || 14));
  const since = new Date(Date.now() - windowDays * 86400000);
  const [products, sold] = await Promise.all([
    prisma.product.findMany({ orderBy: { name: 'asc' }, take: 5000, include: { supplier: { select: { id: true, name: true } } } }),
    prisma.invoiceItem.groupBy({
      by: ['productId'], where: { invoice: { createdAt: { gte: since }, status: { not: 'CANCELLED' } } },
      _sum: { quantity: true },
    }),
  ]);
  const soldBy = new Map(sold.map((r) => [r.productId, r._sum.quantity || 0]));
  const suggestions = products
    .map((p) => {
      const s = reorderSuggestion({ stock: p.stock, reorderPoint: p.reorderPoint, soldInWindow: soldBy.get(p.id) || 0, windowDays, coverDays });
      return {
        productId: p.id, name: p.name, barcode: p.barcode, category: p.category, unit: p.unit,
        stock: p.stock, reorderPoint: p.reorderPoint, damagedStock: p.damagedStock,
        supplierId: p.supplierId, supplierName: p.supplier?.name ?? null,
        soldInWindow: soldBy.get(p.id) || 0, unitCost: p.purchasePrice,
        estimatedCost: Math.round(s.suggestedQty * p.purchasePrice * 100) / 100, ...s,
      };
    })
    .filter((r) => r.needsReorder)
    .sort((a, b) => (a.daysOfCover ?? 9999) - (b.daysOfCover ?? 9999) || a.stock - b.stock);
  res.json({ windowDays, coverDays, suggestions, count: suggestions.length });
}));

// ---- Physical stock counting (INV-004) -----------------------------------
const serializeCount = (session) => ({
  ...session,
  lines: (session.lines || []).map((l) => ({ ...l, discrepancy: countDiscrepancy(l) })),
  countedLines: (session.lines || []).filter((l) => l.countedStock != null).length,
  discrepancyLines: (session.lines || []).filter((l) => countDiscrepancy(l)).length,
});

router.post('/stock-counts', requirePerm('inventory'), wrapInv(async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : null;
  const category = typeof req.body?.category === 'string' && req.body.category.trim() ? req.body.category.trim() : null;
  const productIds = Array.isArray(req.body?.productIds)
    ? [...new Set(req.body.productIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 5000)
    : null;
  const products = await prisma.product.findMany({
    where: { ...(category ? { category } : {}), ...(productIds?.length ? { id: { in: productIds } } : {}) },
    include: { variants: { orderBy: { id: 'asc' } } }, orderBy: { name: 'asc' }, take: 5000,
  });
  if (products.length === 0) throw httpError('No products match this count', 400);
  const session = await prisma.$transaction(async (tx) => {
    const created = await tx.stockCountSession.create({
      data: { name, note: category ? `Category: ${category}` : null, createdById: req.user.id, createdByName: req.user.name },
    });
    const lines = [];
    for (const p of products) {
      if (p.variants.length > 0) {
        for (const v of p.variants) lines.push({ sessionId: created.id, productId: p.id, productName: p.name, variantId: v.id, variantLabel: variantLabel(v), expectedStock: v.stock });
      } else {
        lines.push({ sessionId: created.id, productId: p.id, productName: p.name, expectedStock: p.stock });
      }
    }
    for (let i = 0; i < lines.length; i += 500) await tx.stockCountLine.createMany({ data: lines.slice(i, i + 500) });
    return tx.stockCountSession.findUnique({ where: { id: created.id }, include: { lines: { orderBy: { id: 'asc' } } } });
  });
  res.status(201).json(serializeCount(session));
}));

router.get('/stock-counts', requirePerm('inventory'), wrapInv(async (req, res) => {
  const sessions = await prisma.stockCountSession.findMany({
    orderBy: { createdAt: 'desc' }, take: 100,
    include: { _count: { select: { lines: true } } },
  });
  res.json({ sessions });
}));

router.get('/stock-counts/:id', requirePerm('inventory'), wrapInv(async (req, res) => {
  const session = await prisma.stockCountSession.findUnique({
    where: { id: invId(req) }, include: { lines: { orderBy: { id: 'asc' } } },
  });
  if (!session) throw httpError('Stock count not found', 404);
  res.json(serializeCount(session));
}));

// PUT /api/products/stock-counts/:id/lines { lines: [{ lineId, countedStock|null }] }
router.put('/stock-counts/:id/lines', requirePerm('inventory'), wrapInv(async (req, res) => {
  const id = invId(req);
  const lines = Array.isArray(req.body?.lines) ? req.body.lines.slice(0, 5000) : [];
  if (lines.length === 0) throw httpError('Send at least one counted line', 400);
  const session = await prisma.stockCountSession.findUnique({ where: { id } });
  if (!session) throw httpError('Stock count not found', 404);
  if (session.status !== 'OPEN') throw httpError(`This count is ${session.status.toLowerCase()} and cannot be edited`, 409);
  await prisma.$transaction(async (tx) => {
    for (const l of lines) {
      const counted = l.countedStock == null || l.countedStock === '' ? null : Number(l.countedStock);
      if (counted != null && (!Number.isFinite(counted) || counted < 0 || counted > 1_000_000)) {
        throw httpError('Counted stock must be 0 or more', 400);
      }
      const updated = await tx.stockCountLine.updateMany({
        where: { id: Number(l.lineId), sessionId: id }, data: { countedStock: counted },
      });
      if (updated.count === 0) throw httpError(`Count line ${l.lineId} not found in this session`, 404);
    }
  });
  const fresh = await prisma.stockCountSession.findUnique({ where: { id }, include: { lines: { orderBy: { id: 'asc' } } } });
  res.json(serializeCount(fresh));
}));

// POST /api/products/stock-counts/:id/complete — authorized adjustment:
// admin only; applies each counted discrepancy to live stock (relative to
// CURRENT stock, so sales during the count are not undone) and records a
// COUNT_ADJUST movement per changed line. Uncounted lines are untouched.
router.post('/stock-counts/:id/complete', wrapInv(async (req, res) => {
  if (req.user.role !== 'admin') throw httpError('Only an admin can complete a stock count and apply adjustments', 403);
  const id = invId(req);
  const result = await prisma.$transaction(async (tx) => {
    const session = await tx.stockCountSession.findUnique({ where: { id }, include: { lines: true } });
    if (!session) throw httpError('Stock count not found', 404);
    if (session.status !== 'OPEN') throw httpError(`This count is already ${session.status.toLowerCase()}`, 409);
    let adjusted = 0;
    for (const line of session.lines) {
      const discrepancy = countDiscrepancy(line);
      if (discrepancy == null || discrepancy === 0 || !line.productId) continue;
      const product = await tx.product.findUnique({ where: { id: line.productId } });
      if (!product) continue;
      let variant = null;
      if (line.variantId) variant = await tx.productVariant.findUnique({ where: { id: line.variantId } });
      const newProductStock = Math.max(0, product.stock + discrepancy);
      const appliedDelta = Math.round((newProductStock - product.stock) * 1000) / 1000;
      await tx.product.update({ where: { id: product.id }, data: { stock: newProductStock } });
      let newVariantStock = null;
      if (variant) {
        newVariantStock = Math.max(0, variant.stock + discrepancy);
        await tx.productVariant.update({ where: { id: variant.id }, data: { stock: newVariantStock } });
      }
      await recordMovement(tx, {
        productId: product.id, productName: product.name,
        variantId: line.variantId, variantLabel: line.variantLabel,
        type: 'COUNT_ADJUST', previousStock: product.stock, newStock: newProductStock,
        previousVariantStock: variant ? variant.stock : null, newVariantStock,
        reason: `Physical count #${id}: expected ${line.expectedStock}, counted ${line.countedStock}`,
        referenceType: 'STOCK_COUNT', referenceId: id, user: req.user,
      });
      if (appliedDelta > 0) {
        await generateForStockIncrease(tx, { product, variantId: line.variantId ?? null, addedQty: appliedDelta, createdBy: req.user?.name || null });
      }
      if (appliedDelta !== 0) adjusted++;
      await tx.stockCountLine.update({ where: { id: line.id }, data: { applied: true } });
    }
    const completed = await tx.stockCountSession.update({
      where: { id },
      data: { status: 'COMPLETED', completedById: req.user.id, completedByName: req.user.name, completedAt: new Date() },
      include: { lines: { orderBy: { id: 'asc' } } },
    });
    return { session: completed, adjusted };
  });
  res.json({ ...serializeCount(result.session), adjustedLines: result.adjusted });
}));

router.post('/stock-counts/:id/cancel', requirePerm('inventory'), wrapInv(async (req, res) => {
  const id = invId(req);
  const session = await prisma.stockCountSession.findUnique({ where: { id } });
  if (!session) throw httpError('Stock count not found', 404);
  if (session.status !== 'OPEN') throw httpError(`This count is already ${session.status.toLowerCase()}`, 409);
  const cancelled = await prisma.stockCountSession.update({
    where: { id }, data: { status: 'CANCELLED', completedById: req.user.id, completedByName: req.user.name, completedAt: new Date() },
    include: { lines: { orderBy: { id: 'asc' } } },
  });
  res.json(serializeCount(cancelled));
}));

module.exports = router;
