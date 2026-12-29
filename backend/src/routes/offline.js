// Offline / local-first status + backup/restore (OFFLINE-001..005).
// Status is readable by any signed-in staff (it is the honest "where does
// my data live" answer); backup download and restore are admin + password,
// because a backup file contains the whole shop, password hashes included.
//
// Restore is staged, never live: POST /restore validates and stages the
// file; it is applied at next server start, before the DB opens, with the
// current data preserved in backups/ first (lib/offline.js). The confirm
// password travels in the X-Confirm-Password header because the body is
// the raw backup file.
const express = require('express');
const { requireAuth, requireAdmin, requirePasswordConfirm, verifyPassword } = require('../middleware/auth');
const offline = require('../lib/offline');
const { audit } = require('../lib/audit');

const router = express.Router();
router.use(requireAuth);

router.get('/status', async (req, res) => {
  try {
    res.json(await offline.offlineStatus());
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not read offline status' });
  }
});

router.post('/backup', requireAdmin, requirePasswordConfirm, async (req, res) => {
  try {
    const { filename, bytes } = await offline.createBackupZip();
    audit(req, 'backup.create', 'Backup', filename, { bytes: bytes.length });
    res.type('application/zip')
      .set('Content-Disposition', `attachment; filename="${filename}"`)
      .send(bytes);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Backup failed' });
  }
});

// Raw file upload, capped well above any real shop DB but not unbounded.
const rawBackup = express.raw({ type: () => true, limit: '512mb' });

async function requireHeaderPassword(req, res, next) {
  const ok = await verifyPassword(req.user.id, req.get('x-confirm-password'), req);
  if (!ok) return res.status(401).json({ error: 'Confirm your password to continue', code: 'PASSWORD_CONFIRM_REQUIRED' });
  next();
}

// Validate inflates the uploaded archive, so it is admin + password like
// restore itself; the header password is checked BEFORE the raw body is
// buffered, so an unauthenticated-step-up upload is never read in.
router.post('/restore/validate', requireAdmin, requireHeaderPassword, rawBackup, (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: 'Choose a backup file first' });
  }
  const result = offline.validateBackup(req.body);
  audit(req, 'backup.restore-validate', 'Backup', null, { ok: result.ok, bytes: req.body.length, ...(result.ok ? {} : { code: result.code || null }) });
  if (!result.ok) return res.status(400).json({ error: result.error, code: result.code });
  res.json({ ok: true, summary: result.summary });
});

router.post('/restore', requireAdmin, requireHeaderPassword, rawBackup, (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: 'Choose a backup file first' });
  }
  const result = offline.stageRestore(req.body, req.user.name);
  if (!result.ok) return res.status(400).json({ error: result.error, code: result.code });
  audit(req, 'backup.restore-staged', 'Backup', null, { summary: result.summary });
  res.json({
    ok: true,
    staged: true,
    summary: result.summary,
    message: 'Restore staged. Restart NFS-POS to apply it; current data is preserved in the backups folder first.',
  });
});

router.delete('/restore/staged', requireAdmin, requirePasswordConfirm, (req, res) => {
  const existed = offline.cancelStagedRestore();
  if (existed) audit(req, 'backup.restore-cancelled', 'Backup', null);
  res.json({ ok: true, cancelled: existed });
});

module.exports = router;
