const express = require('express');
const prisma = require('../lib/prisma');
const { requireAuth, hasPerm } = require('../middleware/auth');
const { productFor } = require('../lib/serialize');
const { variantLabel } = require('../lib/variants');

const router = express.Router();
router.use(requireAuth);

// GET /api/search?q=red shirt L — global search across the whole shop, not
// just the sidebar: products (name, barcode, SKU, category, size/color/
// custom variant, variant barcode, and — admins only — NFS code),
// customers, invoices and suppliers. Multi-word queries are AND across
// words, OR across fields, so "red shirt" finds the red shirt even though
// no single field contains both words. Cashier results never carry
// purchasePrice or nfsCode (same serializers as everywhere else).
router.get('/', async (req, res) => {
  const q = (req.query.q || '').toString().trim().slice(0, 120);
  if (q.length < 2) {
    return res.json({ products: [], customers: [], invoices: [], suppliers: [] });
  }
  const terms = q.split(/\s+/).filter(Boolean).slice(0, 6);
  const isAdmin = req.user?.role === 'admin';

  // Product: every term must match some product/variant field.
  const productWhere = {
    AND: terms.map((t) => ({
      OR: [
        { name: { contains: t } },
        { barcode: { contains: t } },
        { sku: { contains: t } },
        { category: { contains: t } },
        ...(isAdmin ? [{ nfsCode: { contains: t.toUpperCase() } }] : []),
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
      ],
    })),
  };

  const canCustomers = hasPerm(req.user, 'customers');
  const canSuppliers = hasPerm(req.user, 'purchasing');
  // Invoice hits carry customer name/phone + totals: staff who handle
  // returns (find the bill) or reports only (audit 70).
  const canInvoices = hasPerm(req.user, 'returns') || hasPerm(req.user, 'reports');
  const [products, customers, invoices, suppliers] = await Promise.all([
    prisma.product.findMany({
      where: productWhere,
      include: { variants: { orderBy: { id: 'asc' } } },
      orderBy: { name: 'asc' },
      take: 20,
    }),
    canCustomers ? prisma.customer.findMany({
      where: { AND: terms.map((t) => ({ OR: [{ name: { contains: t } }, { phone: { contains: t } }] })) },
      orderBy: { name: 'asc' },
      take: 10,
    }) : [],
    canInvoices ? prisma.invoice.findMany({
      where: {
        AND: terms.map((t) => ({
          OR: [
            { invoiceNumber: { contains: t } },
            { customerName: { contains: t } },
            { customerPhone: { contains: t } },
            { items: { some: { OR: [{ name: { contains: t } }, { variantLabel: { contains: t } }] } } },
          ],
        })),
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true, invoiceNumber: true, customerName: true, customerPhone: true,
        totalAmount: true, createdAt: true,
      },
    }) : [],
    canSuppliers ? prisma.supplier.findMany({
      where: {
        AND: terms.map((t) => ({
          OR: [{ name: { contains: t } }, { phone: { contains: t } }, { email: { contains: t } }],
        })),
      },
      orderBy: { name: 'asc' },
      take: 10,
    }).catch(() => []) : [],
  ]);

  res.json({
    products: products.map((p) => {
      const base = productFor(req.user, p);
      if (!isAdmin) delete base.nfsCode;
      return {
        ...base,
        // Which variants matched the words, for display ("Size L · Red").
        matchedVariants: (p.variants || [])
          .filter((v) =>
            terms.some((t) =>
              [v.size, v.color, v.customName, v.customValue, v.barcode]
                .filter(Boolean)
                .some((f) => f.toLowerCase().includes(t.toLowerCase()))
            )
          )
          .map((v) => ({ id: v.id, label: variantLabel(v), stock: v.stock })),
      };
    }),
    customers: customers.map((c) => ({
      id: c.id, name: c.name, phone: c.phone, totalDue: c.totalDue, creditBalance: c.creditBalance,
    })),
    invoices,
    suppliers: suppliers.map((s) => ({ id: s.id, name: s.name, phone: s.phone ?? null })),
  });
});

module.exports = router;
