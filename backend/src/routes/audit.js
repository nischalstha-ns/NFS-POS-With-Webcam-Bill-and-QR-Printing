// GET /api/audit — admin-only view of the sensitive-action audit trail
// (SEC-003). Managers run the shop but do not read the trail about
// themselves; that stays with the owner/admin.
const express = require('express');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { listAudit } = require('../lib/audit');

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get('/', async (req, res) => {
  try {
    res.json(await listAudit(req.query));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load the audit log' });
  }
});

module.exports = router;
