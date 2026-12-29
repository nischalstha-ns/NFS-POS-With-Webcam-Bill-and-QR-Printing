// Codes Center service layer: settings, append-only history, ProductCode
// mirror backfill, template seeding and print-job queue helpers. Routes in
// routes/codes.js stay thin; everything here takes an optional transaction
// client so multi-write operations stay atomic.
const crypto = require('crypto');
const prisma = require('../prisma');
const { allocateNfsCode } = require('../nfs');
const { encrypt, decrypt } = require('../secretBox');
const { validateCode, buildQrPayload, normalizeQrConfig, DEFAULT_QR_CONFIG } = require('./engine');
const { normalizeLayout, normalizeMode, MAX_LABELS_PER_JOB } = require('./layout');

const batchId = () => crypto.randomUUID();

// ---- Settings (PrintSetting key/value) -------------------------------------
const SETTING_KEYS = { qr: 'qrConfig', bridgeUrl: 'bridgeUrl', bridgeTokenEnc: 'bridgeTokenEnc' };

async function getPrintSettings(db = prisma) {
  const rows = await db.printSetting.findMany();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  let qr = { ...DEFAULT_QR_CONFIG };
  if (map[SETTING_KEYS.qr]) {
    try { qr = normalizeQrConfig(JSON.parse(map[SETTING_KEYS.qr])); } catch { /* keep defaults */ }
  }
  return {
    qr,
    bridgeUrl: process.env.PRINT_BRIDGE_URL || map[SETTING_KEYS.bridgeUrl] || '',
    bridgeUrlFromEnv: Boolean(process.env.PRINT_BRIDGE_URL),
    bridgeToken: process.env.PRINT_BRIDGE_TOKEN || decrypt(map[SETTING_KEYS.bridgeTokenEnc]) || '',
    tokenSet: Boolean(process.env.PRINT_BRIDGE_TOKEN || map[SETTING_KEYS.bridgeTokenEnc]),
  };
}

async function putPrintSettings(input, db = prisma) {
  const writes = [];
  if (input.qr !== undefined) {
    const current = await getPrintSettings(db);
    writes.push([SETTING_KEYS.qr, JSON.stringify(normalizeQrConfig({ ...current.qr, ...input.qr }))]);
  }
  if (input.bridgeUrl !== undefined) {
    const url = String(input.bridgeUrl || '').trim().slice(0, 500);
    if (url && !/^https?:\/\//i.test(url)) throw new Error('Bridge URL must start with http:// or https://');
    writes.push([SETTING_KEYS.bridgeUrl, url]);
  }
  if (input.bridgeToken !== undefined) {
    // Write-only: stored AES-GCM encrypted (lib/secretBox), never returned.
    // An empty string clears the stored token.
    writes.push([SETTING_KEYS.bridgeTokenEnc, input.bridgeToken ? encrypt(String(input.bridgeToken)) : '']);
  }
  for (const [key, value] of writes) {
    await db.printSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
  return getPrintSettings(db);
}

// ---- History (append-only, one helper) -------------------------------------
async function recordHistory(db, entry) {
  return db.codeHistory.create({
    data: {
      action: entry.action,
      productId: entry.productId ?? null,
      productCodeId: entry.productCodeId ?? null,
      printJobId: entry.printJobId ?? null,
      batchId: entry.batchId ?? null,
      type: entry.type ?? null,
      value: entry.value ?? null,
      productName: entry.productName ?? null,
      sku: entry.sku ?? null,
      nfsCode: entry.nfsCode ?? null,
      printerKey: entry.printerKey ?? null,
      status: entry.status ?? null,
      quantity: entry.quantity ?? null,
      detailsJson: entry.details ? JSON.stringify(entry.details) : null,
      createdBy: entry.createdBy ?? null,
    },
  });
}

// ---- ProductCode mirror of Product.nfsCode ---------------------------------
// Lazy + idempotent: creates the NFS mirror row if missing, re-points it if
// the product's canonical code changed outside Codes Center. Never touches
// ARCHIVED rows (a regenerated-away code stays archived forever).
async function ensureNfsMirror(product, db = prisma, createdBy = null) {
  if (!product?.nfsCode) return null;
  const existing = await db.productCode.findUnique({
    where: { type_value: { type: 'NFS', value: product.nfsCode } },
  });
  if (existing) {
    if (existing.productId !== product.id || existing.status === 'ARCHIVED') {
      // Archived row for the current canonical code can only mean the code
      // was archived in Codes Center while Product.nfsCode stayed canonical;
      // leave status alone, just keep the link correct.
      if (existing.productId !== product.id) {
        return db.productCode.update({ where: { id: existing.id }, data: { productId: product.id } });
      }
    }
    return existing;
  }
  try {
    return await db.productCode.create({
      data: {
        productId: product.id, type: 'NFS', value: product.nfsCode,
        status: 'ACTIVE', isPrimary: true, version: 1, createdBy,
      },
    });
  } catch (err) {
    if (err.code === 'P2002') {
      return db.productCode.findUnique({ where: { type_value: { type: 'NFS', value: product.nfsCode } } });
    }
    throw err;
  }
}

// Backfill mirrors for every product that has an NFS code. Returns count
// created. Safe to call on every list/overview request (indexed lookups).
async function ensureAllNfsMirrors(db = prisma) {
  const products = await db.product.findMany({
    where: { nfsCode: { not: null } },
    select: { id: true, nfsCode: true },
  });
  if (products.length === 0) return 0;
  // Chunked: one IN list for the whole catalog risks the query-parameter
  // limit on large shops (same class as the lastPrintedMap P2029).
  const existing = [];
  const codes = products.map((p) => p.nfsCode);
  for (let i = 0; i < codes.length; i += 500) {
    existing.push(
      ...(await db.productCode.findMany({
        where: { type: 'NFS', value: { in: codes.slice(i, i + 500) } },
        select: { value: true },
      }))
    );
  }
  const have = new Set(existing.map((e) => e.value));
  const missing = products.filter((p) => !have.has(p.nfsCode));
  for (const p of missing) await ensureNfsMirror(p, db);
  return missing.length;
}

// ---- Templates --------------------------------------------------------------
const SEED_TEMPLATES = [
  { name: 'NFS Standard A4', mode: 'both', description: 'Default A4 sheet, 50×30mm labels with barcode + QR', layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30, marginTopMm: 10, marginBottomMm: 10, marginLeftMm: 10, marginRightMm: 10, gapXMm: 2, gapYMm: 2 } },
  { name: 'Small Product Label', mode: 'barcode', description: 'Compact 38×25mm barcode labels on A4', layout: { paper: 'A4', labelWidthMm: 38, labelHeightMm: 25, marginTopMm: 8, marginBottomMm: 8, marginLeftMm: 8, marginRightMm: 8, gapXMm: 2, gapYMm: 2 } },
  { name: 'Barcode Label', mode: 'barcode', description: 'Barcode only, 50×30mm on A4', layout: { paper: 'A4', labelWidthMm: 50, labelHeightMm: 30, marginTopMm: 10, marginBottomMm: 10, marginLeftMm: 10, marginRightMm: 10, gapXMm: 2, gapYMm: 2, show: { name: true, sku: true, nfs: true, barcodeText: true, price: true, variant: true, logo: false } } },
  { name: 'QR Label', mode: 'qr', description: 'QR only, 40×40mm on A4', layout: { paper: 'A4', labelWidthMm: 40, labelHeightMm: 40, marginTopMm: 10, marginBottomMm: 10, marginLeftMm: 10, marginRightMm: 10, gapXMm: 2, gapYMm: 2 } },
  { name: 'Combined Label', mode: 'both', description: 'Barcode + QR + price, 70×40mm on A4', layout: { paper: 'A4', labelWidthMm: 70, labelHeightMm: 40, marginTopMm: 10, marginBottomMm: 10, marginLeftMm: 10, marginRightMm: 10, gapXMm: 3, gapYMm: 3, show: { name: true, sku: true, nfs: true, barcodeText: true, price: true, variant: true, logo: true } } },
  { name: 'Custom Thermal Label', mode: 'both', description: 'Single 50×30mm label per page for a thermal roll printer', layout: { paper: 'roll', labelWidthMm: 50, labelHeightMm: 30, marginTopMm: 2, marginBottomMm: 2, marginLeftMm: 2, marginRightMm: 2, gapXMm: 0, gapYMm: 0, border: false } },
];

async function seedTemplates(db = prisma) {
  let created = 0;
  for (const t of SEED_TEMPLATES) {
    const existing = await db.printTemplate.findUnique({ where: { name: t.name } });
    if (existing) continue;
    await db.printTemplate.create({
      data: {
        name: t.name, description: t.description, mode: t.mode,
        layoutJson: JSON.stringify(normalizeLayout(t.layout)),
        isSeed: true, isDefault: t.name === 'NFS Standard A4',
      },
    });
    created++;
  }
  return created;
}

const serializeTemplate = (t) => ({
  id: t.id, name: t.name, description: t.description, mode: t.mode,
  layout: safeJson(t.layoutJson, {}), isDefault: t.isDefault, isSeed: t.isSeed,
  createdBy: t.createdBy, createdAt: t.createdAt, updatedAt: t.updatedAt,
});

function safeJson(s, fallback) {
  try { return JSON.parse(s); } catch { return fallback; }
}

// ---- Print jobs --------------------------------------------------------------
const JOB_STATUSES = ['DRAFT', 'VALIDATING', 'QUEUED', 'PAUSED', 'RENDERING', 'READY', 'SUBMITTED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED', 'UNKNOWN'];
const TERMINAL_JOB_STATUSES = ['COMPLETED', 'CANCELLED'];

const serializeJob = (job, { withItems = false } = {}) => ({
  id: job.id, idempotencyKey: job.idempotencyKey, status: job.status,
  output: job.output, mode: job.mode, printerKey: job.printerKey,
  templateId: job.templateId, layout: safeJson(job.layoutJson, {}),
  batchId: job.batchId, totalItems: job.totalItems, totalLabels: job.totalLabels,
  completedLabels: job.completedLabels, failedLabels: job.failedLabels,
  progress: job.progress, error: job.error, createdBy: job.createdBy,
  createdAt: job.createdAt, updatedAt: job.updatedAt,
  startedAt: job.startedAt, completedAt: job.completedAt,
  ...(withItems ? { items: (job.items || []).map(serializeJobItem) } : {}),
});

const serializeJobItem = (i) => ({
  id: i.id, jobId: i.jobId, productId: i.productId, productCodeId: i.productCodeId,
  productName: i.productName, sku: i.sku, nfsCode: i.nfsCode,
  barcodeType: i.barcodeType, barcodeValue: i.barcodeValue, qrPayload: i.qrPayload,
  price: i.price, variantLabel: i.variantLabel, copies: i.copies,
  barcode: i.barcode, qr: i.qr, status: i.status, error: i.error,
  createdAt: i.createdAt, updatedAt: i.updatedAt,
});

// Recovery: jobs left RENDERING/PROCESSING by a crash/restart go back to
// QUEUED (pdf/browser) so they can be rendered again, with the reason kept
// in `error`. Called lazily on the first jobs request (server.js untouched).
async function recoverJobs(db = prisma) {
  const stuck = await db.printJob.findMany({ where: { status: { in: ['RENDERING', 'PROCESSING', 'VALIDATING'] } } });
  for (const job of stuck) {
    await db.printJob.update({
      where: { id: job.id },
      data: { status: 'QUEUED', error: `Recovered after restart (was ${job.status})`, progress: 0 },
    });
    await db.printJobItem.updateMany({
      where: { jobId: job.id, status: { in: ['RENDERING', 'PROCESSING'] } },
      data: { status: 'QUEUED' },
    });
    await recordHistory(db, {
      action: 'JOB_RECOVERED', printJobId: job.id, batchId: job.batchId,
      status: 'QUEUED', printerKey: job.printerKey, quantity: job.totalLabels,
      details: { was: job.status },
    });
  }
  return stuck.length;
}

// Resolve one requested job item into a snapshot row. Invalid items become
// FAILED rows (partial failure) instead of rejecting the whole job.
async function resolveJobItem(db, raw, { mode, qrConfig }) {
  // Exact selected count: copies 0 means print none of this item — never
  // silently round up to 1 (owner report: Print Center must print as
  // many as selected, no more). Missing copies defaults to 1.
  const copies = raw?.copies == null ? 1 : Math.min(1000, Math.max(0, Math.floor(Number(raw.copies)) || 0));
  const base = {
    copies,
    barcode: raw?.barcode !== false,
    qr: raw?.qr !== false,
    variantLabel: raw?.variantLabel ? String(raw.variantLabel).slice(0, 120) : null,
  };
  const productId = Number(raw?.productId);
  if (!Number.isInteger(productId) || productId <= 0) {
    return { ...base, productId: null, productName: String(raw?.productName || 'Unknown product'), status: 'FAILED', error: 'Invalid productId' };
  }
  const product = await db.product.findUnique({ where: { id: productId } });
  if (!product) {
    return { ...base, productId: null, productName: `Product #${productId}`, status: 'FAILED', error: `Product ${productId} not found` };
  }
  const mirror = await ensureNfsMirror(product, db);
  // Barcode symbology: explicit item request > primary active non-QR code >
  // NFS code as CODE128. GTIN values are validated, never derived.
  let barcodeType = raw?.codeType || raw?.barcodeType || null;
  let barcodeValue = raw?.codeValue || raw?.barcodeValue || null;
  let productCodeId = mirror?.id ?? null;
  if (!barcodeValue) {
    const primary = await db.productCode.findFirst({
      where: { productId: product.id, status: 'ACTIVE', type: { notIn: ['QR', 'NFS'] } },
      orderBy: [{ isPrimary: 'desc' }, { id: 'asc' }],
    });
    if (primary) {
      barcodeType = primary.type; barcodeValue = primary.value; productCodeId = primary.id;
    } else if (product.nfsCode) {
      barcodeType = 'CODE128'; barcodeValue = product.nfsCode;
    } else if (product.barcode) {
      barcodeType = 'CODE128'; barcodeValue = product.barcode;
    }
  }
  // Unique per-piece QR label: payload and printed code are the unit code.
  const unitCode = raw?.unitCode ? String(raw.unitCode).trim().toUpperCase().slice(0, 64) : null;
  const snapshot = {
    ...base,
    productId: product.id,
    productCodeId,
    productName: product.name,
    sku: product.sku || null,
    nfsCode: unitCode || product.nfsCode || null,
    price: product.sellingPrice,
    qrPayload: unitCode || buildQrPayload(product, qrConfig),
    barcodeType: barcodeType ? String(barcodeType).toUpperCase() : null,
    barcodeValue: unitCode || (barcodeValue ? String(barcodeValue) : null),
    status: 'QUEUED',
    error: null,
  };
  const wantBarcode = (mode === 'barcode' || mode === 'both') && snapshot.barcode;
  const wantQr = (mode === 'qr' || mode === 'both') && snapshot.qr;
  if (wantBarcode) {
    if (!snapshot.barcodeValue) {
      snapshot.status = 'FAILED';
      snapshot.error = 'Product has no code to print as a barcode';
    } else {
      const v = validateCode(snapshot.barcodeType || 'CODE128', snapshot.barcodeValue);
      if (!v.valid) {
        snapshot.status = 'FAILED';
        snapshot.error = v.errors.join('; ');
      } else {
        snapshot.barcodeType = v.type === 'NFS' ? 'CODE128' : v.type;
        snapshot.barcodeValue = v.normalizedValue;
      }
    }
  }
  if (snapshot.status !== 'FAILED' && wantQr && !snapshot.qrPayload) {
    snapshot.status = 'FAILED';
    snapshot.error = 'Product has no QR payload (no NFS/SKU/barcode)';
  }
  if (snapshot.status !== 'FAILED' && mode === 'info' && !snapshot.barcodeValue && !snapshot.qrPayload) {
    snapshot.status = 'FAILED';
    snapshot.error = 'Product has no code to print';
  }
  return snapshot;
}

// Create a print job (idempotent on idempotencyKey). Returns {job, created}.
// Bridge submission is the caller's job (routes) so this stays DB-only.
async function createPrintJob(db, input, createdBy) {
  const idempotencyKey = input.idempotencyKey ? String(input.idempotencyKey).slice(0, 200) : null;
  if (idempotencyKey) {
    const existing = await db.printJob.findUnique({ where: { idempotencyKey }, include: { items: true } });
    if (existing) return { job: existing, created: false };
  }
  let mode = normalizeMode(input.mode);
  const output = ['pdf', 'browser', 'bridge'].includes(input.output) ? input.output : 'pdf';
  let layoutInput = input.layout || {};
  let templateId = null;
  if (input.templateId) {
    const template = await db.printTemplate.findUnique({ where: { id: Number(input.templateId) } });
    if (!template) throw Object.assign(new Error(`Template ${input.templateId} not found`), { status: 404 });
    templateId = template.id;
    if (!input.layout) layoutInput = safeJson(template.layoutJson, {});
    if (!input.mode) mode = normalizeMode(template.mode);
  }
  const layout = normalizeLayout(layoutInput); // throws on impossible geometry
  const itemsIn = Array.isArray(input.items) ? input.items : [];
  if (itemsIn.length === 0) throw Object.assign(new Error('Job needs at least one item'), { status: 400 });
  if (itemsIn.length > 2000) throw Object.assign(new Error('Too many distinct items in one job (max 2000)'), { status: 400 });
  const copiesOf = (i) => (i?.copies == null ? 1 : Math.min(1000, Math.max(0, Math.floor(Number(i.copies)) || 0)));
  const totalLabels = itemsIn.reduce((sum, i) => sum + copiesOf(i), 0);
  if (totalLabels === 0) throw Object.assign(new Error('Select at least one label to print (copies are 0)'), { status: 400 });
  if (totalLabels > MAX_LABELS_PER_JOB) {
    throw Object.assign(new Error(`Job has ${totalLabels} labels; the per-job cap is ${MAX_LABELS_PER_JOB}. Split it into smaller jobs.`), { status: 400 });
  }
  const settings = await getPrintSettings(db);
  const resolved = [];
  for (const raw of itemsIn) { if (copiesOf(raw) === 0) continue; resolved.push(await resolveJobItem(db, raw, { mode, qrConfig: settings.qr })); }
  const failedLabels = resolved.filter((i) => i.status === 'FAILED').reduce((s, i) => s + i.copies, 0);
  const batch = batchId();
  const status = input.draft ? 'DRAFT'
    : failedLabels >= totalLabels ? 'FAILED'
      : output === 'bridge' ? 'QUEUED' : 'READY';
  let job;
  try {
    job = await db.printJob.create({
      data: {
        idempotencyKey, status, output, mode,
        printerKey: input.printerKey ? String(input.printerKey).slice(0, 200) : null,
        templateId, layoutJson: JSON.stringify(layout), batchId: batch,
        totalItems: resolved.length, totalLabels, failedLabels,
        progress: 0,
        error: status === 'FAILED' ? 'Every item failed validation' : null,
        createdBy,
        items: { create: resolved },
      },
      include: { items: true },
    });
  } catch (err) {
    // Concurrent duplicate idempotencyKey: return the winner, no double history.
    if (err.code === 'P2002' && idempotencyKey) {
      const existing = await db.printJob.findUnique({ where: { idempotencyKey }, include: { items: true } });
      if (existing) return { job: existing, created: false };
    }
    throw err;
  }
  await recordHistory(db, {
    action: 'JOB_CREATED', printJobId: job.id, batchId: batch, status: job.status,
    printerKey: job.printerKey, quantity: totalLabels, createdBy,
    details: { output, mode, totalItems: resolved.length, failedLabels },
  });
  return { job, created: true };
}

module.exports = {
  batchId, getPrintSettings, putPrintSettings, recordHistory,
  ensureNfsMirror, ensureAllNfsMirrors,
  SEED_TEMPLATES, seedTemplates, serializeTemplate, safeJson,
  JOB_STATUSES, TERMINAL_JOB_STATUSES, serializeJob, serializeJobItem,
  recoverJobs, resolveJobItem, createPrintJob,
  allocateNfsCode, validateCode, buildQrPayload,
};
