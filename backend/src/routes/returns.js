const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requirePerm, requirePasswordConfirm } = require('../middleware/auth');
const { round2 } = require('../lib/pricing');
const { notifyStockChange } = require('../lib/webhooks');
const { normalizeSerial } = require('../lib/serials');
const { qtySchema } = require('../lib/qty');
const verifactu = require('../lib/verifactu/service');
const { TENDER_METHODS } = require('../lib/nepalPayments');

const { getSettings } = require('../lib/settings');
const { assertExchangeValidity } = require('../lib/exchangeValidity');
const { httpError } = require('../lib/http');
const { audit } = require('../lib/audit');
const { recordMovement } = require('../lib/stockMovements');
const { recordUnitReturns } = require('../lib/unitCodes');
const { resolveExchangeScan } = require('../lib/exchangeScan');
const router = express.Router();
router.use(requireAuth, requirePerm('returns'));

const returnSchema = z.object({
  invoiceId: z.number().int().positive(),
  items: z
    .array(
      z.object({
        invoiceItemId: z.number().int().positive(),
        quantity: qtySchema,
        serials: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
        unitCodes: z.array(z.string().trim().min(1).max(64)).max(1000).optional(),
        condition: z.enum(['GOOD', 'DAMAGED']).optional(),
      })
    )
    .min(1)
    .refine((lines) => new Set(lines.map((l) => l.invoiceItemId)).size === lines.length, {
      message: 'Each invoice line may appear only once per return',
    }),
  refundMethod: z.enum([...TENDER_METHODS, 'DUE_ADJUST']).default('CASH'),
  // Admin override for a return past the exchange-validity window.
  exchangeOverride: z.boolean().default(false),
  note: z.string().trim().max(200).optional().or(z.literal('')),
});

// POST /api/returns — return one or more lines from a past invoice. Restocks
// the returned quantity, refunds either as cash/card/eSewa/FonePay/QR (informational —
// no ledger beyond this record) or by reducing the customer's outstanding
// due. "Already returned" is computed by summing prior ReturnItem rows for
// each invoice item rather than a running counter, so the same unit can
// never be returned twice even across multiple partial returns.
router.post('/', requirePasswordConfirm, async (req, res) => {
  const parsed = returnSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const body = parsed.data;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findUnique({ where: { id: body.invoiceId }, include: { items: true } });
      if (!invoice) throw httpError('Invoice not found', 404);
      if (invoice.status === 'CANCELLED') throw httpError(`Bill ${invoice.invoiceNumber} is cancelled — nothing can be returned against it`, 409);
      assertExchangeValidity({
        settings: await getSettings(tx),
        invoice,
        override: Boolean(body.exchangeOverride),
        user: req.user,
      });

      const itemMap = new Map(invoice.items.map((it) => [it.id, it]));
      const returnLines = [];
      for (const line of body.items) {
        const invoiceItem = itemMap.get(line.invoiceItemId);
        if (!invoiceItem || invoiceItem.invoiceId !== invoice.id) {
          throw httpError('Invoice item not found on this invoice', 404);
        }
        const alreadyReturned = await tx.returnItem.aggregate({
          where: { invoiceItemId: invoiceItem.id },
          _sum: { quantity: true },
        });
        const returnable = invoiceItem.quantity - (alreadyReturned._sum.quantity || 0);
        if (line.quantity > returnable + 1e-9) {
          throw Object.assign(
            new Error(`Only ${returnable} of "${invoiceItem.name}" can still be returned`),
            { status: 409 }
          );
        }
        // Refund proportionally to what was actually charged for this line
        // (invoiceItem.total already reflects any per-line discount
        // proration), not the pre-discount unit price.
        const refundAmount = round2((invoiceItem.total / invoiceItem.quantity) * line.quantity);
        // If IMEIs were recorded on this line, the return must say which ones come back.
        let units = [];
        const soldUnits = await tx.serialUnit.findMany({ where: { invoiceItemId: invoiceItem.id, status: 'SOLD' } });
        if (soldUnits.length > 0) {
          const sers = new Set((line.serials || []).map(normalizeSerial));
          units = soldUnits.filter((u) => sers.has(u.serial));
          if (sers.size !== line.quantity || units.length !== sers.size) {
            throw httpError(`Returning "${invoiceItem.name}": enter the ${line.quantity} IMEI / serial number(s) being returned (from this bill)`, 400);
          }
        }
        returnLines.push({ invoiceItem, quantity: line.quantity, refundAmount, units, unitCodes: line.unitCodes, condition: line.condition });
      }

      const totalRefund = round2(returnLines.reduce((sum, l) => sum + l.refundAmount, 0));

      if (body.refundMethod === 'DUE_ADJUST') {
        if (!invoice.customerId) {
          throw httpError('This invoice has no customer to adjust a due for', 400);
        }
      }

      const openShift = await tx.shift.findFirst({ where: { userId: req.user.id, closedAt: null }, select: { id: true } });
      const created = await tx.return.create({
        data: {
          invoiceId: invoice.id,
          customerId: invoice.customerId,
          shiftId: openShift?.id ?? null,
          totalRefund,
          refundMethod: body.refundMethod,
          note: body.note || null,
          items: {
            create: returnLines.map((l) => ({
              invoiceItemId: l.invoiceItem.id,
              productId: l.invoiceItem.productId,
              name: l.invoiceItem.name,
              quantity: l.quantity,
              refundAmount: l.refundAmount,
            })),
          },
        },
        include: { items: true },
      });

      // Spain VERI*FACTU: a corrective invoice of the original sale, in this same transaction.
      await verifactu.recordReturn(tx, await getSettings(tx), created, invoice.items);

      for (const l of returnLines) {
        await recordUnitReturns(tx, {
          invoiceItemId: l.invoiceItem.id, quantity: l.quantity,
          unitCodes: l.unitCodes, condition: l.condition,
        });
        for (const u of l.units) {
          await tx.serialUnit.update({ where: { id: u.id }, data: { status: 'RETURNED' } });
          await tx.serialEvent.create({ data: { serialId: u.id, type: 'RETURNED', invoiceId: invoice.id, note: `Return #${created.id}` } });
        }
        const beforeProduct = await tx.product.findUnique({ where: { id: l.invoiceItem.productId }, select: { name: true, stock: true } });
        await tx.product.update({
          where: { id: l.invoiceItem.productId },
          data: { stock: { increment: l.quantity } },
        });
        let beforeVariantStock = null;
        if (l.invoiceItem.variantId) {
          const bv = await tx.productVariant.findUnique({ where: { id: l.invoiceItem.variantId }, select: { stock: true } });
          beforeVariantStock = bv?.stock ?? null;
          await tx.productVariant.update({
            where: { id: l.invoiceItem.variantId },
            data: { stock: { increment: l.quantity } },
          });
        }
        if (beforeProduct) {
          await recordMovement(tx, {
            productId: l.invoiceItem.productId, productName: beforeProduct.name,
            variantId: l.invoiceItem.variantId ?? null, variantLabel: l.invoiceItem.variantLabel ?? null,
            type: 'RETURN', previousStock: beforeProduct.stock, newStock: beforeProduct.stock + l.quantity,
            previousVariantStock: beforeVariantStock,
            newVariantStock: beforeVariantStock == null ? null : beforeVariantStock + l.quantity,
            reason: 'Return restock', referenceType: 'RETURN', referenceId: created.id,
            referenceLabel: invoice.invoiceNumber, user: req.user,
          });
        }
      }

      if (body.refundMethod === 'DUE_ADJUST' && invoice.customerId) {
        const customer = await tx.customer.findUnique({ where: { id: invoice.customerId } });
        const adjust = Math.min(totalRefund, customer.totalDue);
        if (adjust > 0) {
          await tx.customer.update({ where: { id: invoice.customerId }, data: { totalDue: { decrement: adjust } } });
        }
      }

      return { created, productIds: [...new Set(returnLines.map((l) => l.invoiceItem.productId))] };
    });

    if (result.productIds.length > 0) {
      prisma.product
        .findMany({ where: { id: { in: result.productIds }, sku: { not: null } } })
        .then((products) => notifyStockChange(products.map((p) => ({ sku: p.sku, stock: p.stock }))))
        .catch((err) => console.error('post-return stock webhook lookup failed', err));
    }

    audit(req, 'return.create', 'Return', result.created.id, {
      invoiceId: body.invoiceId,
      totalRefund: result.created.totalRefund,
      refundMethod: body.refundMethod,
      exchangeOverride: Boolean(body.exchangeOverride),
    });
    res.status(201).json(result.created);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Return failed', ...(err.code ? { code: err.code } : {}) });
  }
});

// POST /api/returns/scan — easy exchange: one scanned code (bill QR,
// invoice number, unique unit QR, product barcode/SKU/NFS) → original bill,
// customer, returnable lines, validity. Read-only; the actual return still
// goes through checkout / POST / with password confirm. `drafted` lines
// already queued in this checkout are subtracted so the same piece cannot
// be queued twice.
const scanSchema = z.object({
  code: z.string().trim().min(1).max(512),
  drafted: z.array(z.object({
    invoiceId: z.number().int().positive(),
    invoiceItemId: z.number().int().positive(),
    quantity: z.number().nonnegative(),
  })).max(200).optional(),
});
router.post('/scan', async (req, res) => {
  const parsed = scanSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Scan a code first', code: 'EXCHANGE_NOT_FOUND' });
  try {
    const result = await resolveExchangeScan(parsed.data.code, {
      settings: await getSettings(),
      drafted: parsed.data.drafted || [],
    });
    res.json(result);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Exchange scan failed', ...(err.code ? { code: err.code } : {}) });
  }
});

// GET /api/returns/by-invoice/:invoiceId — returns already made against an
// invoice, so the frontend can compute remaining returnable quantity per
// line without re-deriving it from raw ReturnItem rows itself.
router.get('/by-invoice/:invoiceId', async (req, res) => {
  const invoiceId = Number(req.params.invoiceId);
  if (!Number.isInteger(invoiceId)) return res.status(400).json({ error: 'Invalid invoice id' });
  const returns = await prisma.return.findMany({
    where: { invoiceId },
    include: { items: true },
    orderBy: { createdAt: 'desc' },
  });
  res.json(returns);
});

module.exports = router;
