const express = require('express');
const { requireAuth, requirePerm } = require('../middleware/auth');
const reports = require('../lib/reports');
const { audit } = require('../lib/audit');

const router = express.Router();
router.use(requireAuth, requirePerm('reports'));

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Report failed' });
  }
};

router.get('/admin-dashboard', wrap(async (req, res) => res.json(await reports.adminDashboard())));

router.get('/overview', wrap(async (req, res) => res.json(await reports.overview(req.query.from, req.query.to))));

// GET /api/reports/dead-stock?days=60|90&limit=200 — clearance list:
// in-stock items with no sale for `days`+, locked cost value, discount tiers.
router.get('/dead-stock', wrap(async (req, res) =>
  res.json(await reports.deadStock(req.query.days, { limit: Number(req.query.limit) || 200, includeNfsCode: req.user.role === 'admin' }))
));

router.get('/compare', wrap(async (req, res) => {
  const period = ['day', 'week', 'month'].includes(req.query.period) ? req.query.period : 'week';
  res.json(await reports.compare(period));
}));

router.get('/gstr1', wrap(async (req, res) => res.json(await reports.gstr1(String(req.query.month)))));

router.get('/gstr1.csv', wrap(async (req, res) => {
  const report = await reports.gstr1(String(req.query.month));
  const section = String(req.query.section || 'b2cs');
  const csv = reports.gstr1Csv(report, section);
  audit(req, 'export.gstr1', 'Report', null, { month: report.month, section });
  res.type('text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="gstr1-${report.month}-${section}.csv"`).send(csv);
}));

router.get('/by-cashier', wrap(async (req, res) => res.json(await reports.salesByCashier(req.query.from, req.query.to))));

router.get('/by-product', wrap(async (req, res) => res.json(await reports.salesByProduct(req.query.from, req.query.to, req.query.limit))));

router.get('/payment-reconciliation', wrap(async (req, res) => res.json(await reports.paymentReconciliation(req.query.from, req.query.to))));

router.get('/inventory-valuation', wrap(async (req, res) => res.json(await reports.inventoryValuation())));

router.get('/inventory-export.csv', wrap(async (req, res) => {
  const csv = await reports.inventoryExportCsv();
  audit(req, 'export.inventory', 'Report', null, { bytes: csv.length });
  res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="inventory-export.csv"').send(csv);
}));

router.get('/tax-summary.csv', wrap(async (req, res) => {
  const csv = await reports.taxSummaryCsv(req.query.from, req.query.to);
  audit(req, 'export.tax-summary', 'Report', null, { from: req.query.from || null, to: req.query.to || null });
  res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="tax-summary.csv"').send(csv);
}));

module.exports = router;
