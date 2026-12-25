const express = require('express');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { allocateNfsCode } = require('../lib/nfs');
const { getSettings } = require('../lib/settings');
const { buildZpl, buildEpl } = require('../lib/labels');
const { htmlLabelPage } = require('../lib/nfsLabel');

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
// the next product entry (admin sidebar dynamic QR). Every call returns a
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
