// Exchange / return scan lookup: one scanned code → the original bill and
// its returnable lines, so exchange is "scan, pick, done" instead of typing
// a bill number and hunting rows.
//
// Accepted codes (USB scanner, device camera, paired phone, or typed):
//   1. Bill QR payload printed on the receipt: "NFS-BILL:<invoiceNumber>"
//      (also JSON / URL payloads carrying invoiceNumber / bill / invoiceId)
//   2. Invoice number typed exactly (case-insensitive)
//   3. Unique per-piece unit QR (NFS-001-0007) → pins bill + line + piece
//   4. Product barcode / SKU / NFS code / variant barcode → recent bills
//      containing that product with quantity still returnable (candidates)
//
// Returns { kind: 'bill'|'unit'|'product', invoice, lines, validity, ... }
// or throws httpError with a plain message + stable code:
//   EXCHANGE_NOT_FOUND, EXCHANGE_ALREADY_RETURNED, EXCHANGE_NOT_SOLD,
//   EXCHANGE_BILL_CANCELLED.
// Validity expiry is reported (validity.expired), not thrown, so the UI can
// show the bill and offer the admin override that checkout already enforces.
const { httpError } = require('./http');
const { round2 } = require('./pricing');
const { validityDays } = require('./exchangeValidity');
const { normalizeUnitCode, isUnitCode } = require('./unitCodes');
const { parseScanPayload } = require('./posSearch');

const DAY_MS = 86400000;
const BILL_PREFIX = 'NFS-BILL:';

function billQrPayload(invoiceNumber) {
  return `${BILL_PREFIX}${invoiceNumber}`;
}

// Extract an invoice reference from whatever was scanned. Returns
// { invoiceNumber } | { invoiceId } | null.
function parseBillPayload(raw) {
  const code = String(raw ?? '').trim();
  if (!code) return null;
  if (code.toUpperCase().startsWith(BILL_PREFIX)) {
    const num = code.slice(BILL_PREFIX.length).trim();
    return num ? { invoiceNumber: num } : null;
  }
  if (code.startsWith('{')) {
    try {
      const obj = JSON.parse(code);
      const num = obj.invoiceNumber || obj.billNumber || obj.bill || obj.invoice;
      if (typeof num === 'string' && num.trim()) return { invoiceNumber: num.trim() };
      const id = Number(obj.invoiceId);
      if (Number.isInteger(id) && id > 0) return { invoiceId: id };
    } catch { /* not JSON — fall through */ }
    return null;
  }
  if (/^https?:\/\//i.test(code)) {
    try {
      const url = new URL(code);
      const num = url.searchParams.get('bill') || url.searchParams.get('invoiceNumber') || url.searchParams.get('invoice');
      if (num) return { invoiceNumber: num };
      const id = Number(url.searchParams.get('invoiceId'));
      if (Number.isInteger(id) && id > 0) return { invoiceId: id };
      const seg = url.pathname.split('/').filter(Boolean).pop();
      if (seg && /[-/]/.test(seg) === false && seg.length >= 4) return { invoiceNumber: decodeURIComponent(seg) };
    } catch { /* not a URL */ }
  }
  return null;
}

function validityInfo(settings, invoice, now = new Date()) {
  const days = validityDays(settings);
  const ageDays = Math.max(0, Math.floor((now.getTime() - new Date(invoice.createdAt).getTime()) / DAY_MS));
  return {
    days,
    ageDays,
    unlimited: days === 0,
    expired: days > 0 && ageDays > days,
    daysLeft: days === 0 ? null : Math.max(0, days - ageDays),
  };
}

// Build the exchange view of one invoice: returnable qty per line after
// prior returns (and lines already queued in this checkout, when given).
async function invoiceExchangeView(prisma, invoice, { settings = null, drafted = [], preselect = null, now = new Date() } = {}) {
  if (invoice.status === 'CANCELLED') {
    throw httpError(`Bill ${invoice.invoiceNumber} is cancelled — exchange is not possible on it. / यो बिल रद्द भएको छ, साटासाट मिल्दैन।`, 409, 'EXCHANGE_BILL_CANCELLED');
  }
  const itemIds = (invoice.items || []).map((it) => it.id);
  const past = itemIds.length
    ? await prisma.returnItem.findMany({ where: { invoiceItemId: { in: itemIds } }, select: { invoiceItemId: true, quantity: true } }).catch(() => [])
    : [];
  const returnedByItem = new Map();
  for (const r of past) returnedByItem.set(r.invoiceItemId, (returnedByItem.get(r.invoiceItemId) || 0) + r.quantity);
  for (const d of drafted || []) {
    if (d.invoiceId === invoice.id) returnedByItem.set(d.invoiceItemId, (returnedByItem.get(d.invoiceItemId) || 0) + (Number(d.quantity) || 0));
  }
  const lines = (invoice.items || []).map((it) => {
    const returned = returnedByItem.get(it.id) || 0;
    const returnable = Math.max(0, round2(it.quantity - returned));
    const pre = preselect && preselect.invoiceItemId === it.id ? preselect : null;
    return {
      invoiceItemId: it.id,
      productId: it.productId,
      variantId: it.variantId ?? null,
      variantLabel: it.variantLabel ?? null,
      name: it.name,
      quantity: it.quantity,
      returned,
      returnable,
      unitPaid: it.quantity ? round2(it.total / it.quantity) : 0,
      preselectedQty: pre ? Math.min(pre.quantity || 1, returnable) : 0,
      unitCodes: pre?.unitCodes || [],
    };
  });
  return {
    invoice: {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      createdAt: invoice.createdAt,
      customerId: invoice.customerId ?? null,
      customerName: invoice.customerName,
      customerPhone: invoice.customerPhone ?? null,
      totalAmount: invoice.totalAmount,
      paymentMethod: invoice.paymentMethod,
      status: invoice.status,
    },
    lines,
    validity: validityInfo(settings, invoice, now),
    allReturned: lines.every((l) => l.returnable <= 0),
  };
}

const INVOICE_INCLUDE = { items: true };

async function findInvoice(prisma, ref) {
  if (ref.invoiceId) return prisma.invoice.findUnique({ where: { id: ref.invoiceId }, include: INVOICE_INCLUDE });
  const num = String(ref.invoiceNumber || '').trim();
  if (!num) return null;
  const exact = await prisma.invoice.findUnique({ where: { invoiceNumber: num }, include: INVOICE_INCLUDE });
  if (exact) return exact;
  // Case-insensitive fallback for typed numbers (SQLite LIKE is CI for ASCII).
  const ci = await prisma.invoice.findFirst({
    where: { invoiceNumber: { equals: num } },
    include: INVOICE_INCLUDE,
  }).catch(() => null);
  if (ci) return ci;
  const rows = await prisma.invoice.findMany({
    where: { invoiceNumber: { contains: num } },
    include: INVOICE_INCLUDE,
    take: 5,
  }).catch(() => []);
  return rows.find((r) => r.invoiceNumber.toLowerCase() === num.toLowerCase()) || null;
}

// Main entry. `prisma` injectable for tests.
async function resolveExchangeScan(rawCode, { prisma, settings = null, drafted = [], now = new Date() } = {}) {
  const code = String(rawCode ?? '').trim();
  if (!code || code.length > 512) {
    throw httpError('Scan a bill QR, unit QR or product barcode first. / पहिले बिल QR, सामानको QR वा बारकोड स्क्यान गर्नुहोस्।', 400, 'EXCHANGE_NOT_FOUND');
  }
  const db = prisma || require('./prisma');

  // 1) Bill QR payload / typed invoice number.
  const billRef = parseBillPayload(code);
  if (billRef) {
    const invoice = await findInvoice(db, billRef);
    if (!invoice) throw httpError(`Bill not found: ${billRef.invoiceNumber || billRef.invoiceId}. / बिल भेटिएन।`, 404, 'EXCHANGE_NOT_FOUND');
    return { kind: 'bill', code, ...(await invoiceExchangeView(db, invoice, { settings, drafted, now })) };
  }

  // 2) Unique per-piece unit QR.
  if (isUnitCode(code) || db.unitCode?.findUnique) {
    const unit = await db.unitCode.findUnique({
      where: { code: normalizeUnitCode(code) },
      include: { product: true, variant: true, invoiceItem: { include: { invoice: { include: INVOICE_INCLUDE } } } },
    }).catch(() => null);
    if (unit) {
      if (unit.status === 'RETURNED') {
        throw httpError(`This piece (${unit.code}) was already returned. / यो सामान पहिले नै फिर्ता भइसकेको छ।`, 409, 'EXCHANGE_ALREADY_RETURNED');
      }
      if (unit.status === 'DAMAGED') {
        throw httpError(`This piece (${unit.code}) is marked damaged. / यो सामान बिग्रिएको भनेर राखिएको छ।`, 409, 'EXCHANGE_ALREADY_RETURNED');
      }
      if (unit.status !== 'SOLD' || !unit.invoiceItem?.invoice) {
        throw httpError(`This piece (${unit.code}) has not been sold yet, so there is no bill to exchange. / यो सामान बेचिएको छैन, साटासाट गर्ने बिल छैन।`, 409, 'EXCHANGE_NOT_SOLD');
      }
      const invoice = unit.invoiceItem.invoice;
      const view = await invoiceExchangeView(db, invoice, {
        settings, drafted, now,
        preselect: { invoiceItemId: unit.invoiceItemId, quantity: 1, unitCodes: [unit.code] },
      });
      const line = view.lines.find((l) => l.invoiceItemId === unit.invoiceItemId);
      if (!line || line.returnable <= 0) {
        throw httpError(`This piece (${unit.code}) was already returned. / यो सामान पहिले नै फिर्ता भइसकेको छ।`, 409, 'EXCHANGE_ALREADY_RETURNED');
      }
      return { kind: 'unit', code, unitCode: unit.code, ...view };
    }
    if (isUnitCode(code)) {
      throw httpError(`Unit QR not found: ${normalizeUnitCode(code)}. / यो QR भेटिएन।`, 404, 'EXCHANGE_NOT_FOUND');
    }
  }

  // 3) Typed invoice number (exact, any format the shop uses).
  const byNumber = await findInvoice(db, { invoiceNumber: code });
  if (byNumber) {
    return { kind: 'bill', code, ...(await invoiceExchangeView(db, byNumber, { settings, drafted, now })) };
  }

  // 4) Product barcode / SKU / NFS code / variant barcode → candidate bills.
  let product = null;
  let variantId = null;
  product = await db.product.findUnique({ where: { barcode: code } }).catch(() => null);
  if (!product) product = await db.product.findUnique({ where: { sku: code } }).catch(() => null);
  if (!product) {
    const variant = await db.productVariant.findUnique({ where: { barcode: code }, include: { product: true } }).catch(() => null);
    if (variant) { product = variant.product; variantId = variant.id; }
  }
  if (!product) {
    const ref = parseScanPayload(code);
    if (ref.nfsCode) product = await db.product.findUnique({ where: { nfsCode: ref.nfsCode } }).catch(() => null);
    if (!product && ref.productId) product = await db.product.findUnique({ where: { id: ref.productId } }).catch(() => null);
  }
  if (product) {
    const items = await db.invoiceItem.findMany({
      where: { productId: product.id, ...(variantId ? { variantId } : {}), invoice: { status: { not: 'CANCELLED' } } },
      include: { invoice: { include: INVOICE_INCLUDE } },
      orderBy: { id: 'desc' },
      take: 30,
    });
    const seen = new Set();
    const candidates = [];
    for (const it of items) {
      if (seen.has(it.invoiceId)) continue;
      seen.add(it.invoiceId);
      const view = await invoiceExchangeView(db, it.invoice, {
        settings, drafted, now,
        preselect: { invoiceItemId: it.id, quantity: 1 },
      }).catch(() => null);
      if (!view) continue;
      const line = view.lines.find((l) => l.invoiceItemId === it.id);
      if (line && line.returnable > 0) candidates.push(view);
      if (candidates.length >= 10) break;
    }
    if (candidates.length === 0) {
      throw httpError(`"${product.name}" was not sold on any bill that can still be exchanged. / यो सामान साटासाट गर्न मिल्ने बिलमा बेचिएको छैन।`, 404, 'EXCHANGE_NOT_FOUND');
    }
    return {
      kind: 'product',
      code,
      product: { id: product.id, name: product.name },
      candidates,
      // Single candidate: open it directly, no extra tap.
      ...(candidates.length === 1 ? candidates[0] : {}),
    };
  }

  throw httpError(`Not found: ${code}. Scan the bill QR, the item QR, or type the bill number. / भेटिएन। बिल QR वा सामानको QR स्क्यान गर्नुहोस्, वा बिल नम्बर लेख्नुहोस्।`, 404, 'EXCHANGE_NOT_FOUND');
}

// Difference helper shared by UI/tests: new cart total vs return value.
function exchangeDifference(newTotal, returnTotal) {
  const diff = round2((Number(newTotal) || 0) - (Number(returnTotal) || 0));
  return {
    diff,
    customerPays: diff > 0 ? diff : 0,
    refundToCustomer: diff < 0 ? -diff : 0,
    even: diff === 0,
  };
}

module.exports = { resolveExchangeScan, parseBillPayload, billQrPayload, validityInfo, exchangeDifference, BILL_PREFIX };
