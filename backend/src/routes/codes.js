const express = require('express');
const path = require('path');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { allocateNfsCode, formatNfs } = require('../lib/nfs');
const { getSettings } = require('../lib/settings');
const { buildZpl, buildEpl, clean } = require('../lib/labels');
const { htmlLabelPage } = require('../lib/nfsLabel');

const router = express.Router();
// Admin-only: NFS codes are never shown to cashiers or customers.
router.use(requireAuth, requireAdmin);

// GET /api/codes — all NFS codes, newest first (products include NFS only
// for admins, so this is the canonical source for the admin codes list).
router.get('/', async (req, res) => {
  const products = await prisma.product.findMany({
    where: { nfsCode: { not: null } },
    orderBy: { nfsCode: 'asc' },
    select: { id: true, nfsCode: true, barcode: true, name: true, sku: true },
  });
  res.json({ products });
});

// POST /api/codes/generate — allocate a new, never-used NFS number without
// creating a product (useful to pre-print a label for a future item).
router.post('/generate', async (req, res) => {
  const code = await allocateNfsCode();
  res.status(201).json({ nfsCode: code });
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
    copies: Number(req.query.copies) || 1,
    size: String(req.query.size || ''),
  };
  // Swap the barcode payload for the NFS code so the label carries NFS too.
  const zpl = epl ? buildEpl(opts) : buildZpl(opts);
  res.type('text/plain; charset=utf-8').set('Content-Disposition', `attachment; filename="nfs-${product.nfsCode}.${epl ? 'epl' : 'zpl'}"`).send(zpl);
});

module.exports = router;
