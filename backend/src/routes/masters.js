const express = require('express');
const multer = require('multer');
const { parse } = require('csv-parse/sync');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin, requireSettingsUnlock } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 10, parts: 12 } });
// Multer errors (oversize file, wrong field) are client errors, not 500s.
const uploadFile = (req, res, next) =>
  upload.single('file')(req, res, (err) =>
    err ? res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 25 MB)' : 'Upload failed' }) : next()
  );

// Bulk reference data (HSN/SAC codes, PIN codes, IFSC codes) is admin-
// imported from CSV rather than bundled with the app — see README >
// Reference data & validation for why. Each import REPLACES the existing
// rows for that dataset (a full refresh, not an incremental merge), so
// re-importing an updated official file is always safe.

function lowercaseKeys(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) out[k.trim().toLowerCase()] = typeof v === 'string' ? v.trim() : v;
  return out;
}

const MAX_IMPORT_ROWS = 250000; // IFSC directory is ~170k rows; beyond that is not reference data
function parseCsv(buffer) {
  const rows = parse(buffer, { columns: true, skip_empty_lines: true, trim: true, bom: true }).map(lowercaseKeys);
  if (rows.length > MAX_IMPORT_ROWS) {
    throw Object.assign(new Error(`Too many rows (max ${MAX_IMPORT_ROWS})`), { status: 413 });
  }
  return rows;
}
const field = (v, max) => (v == null || v === '' ? null : String(v).trim().slice(0, max));

// SQLite (unlike Postgres/MySQL) doesn't support Prisma's `skipDuplicates`
// on createMany, so a messy source CSV with repeated keys would otherwise
// crash the import on a unique-constraint error — de-dupe here instead
// (last occurrence of a given key wins).
async function chunkedCreateMany(model, rows, keyFn, chunkSize = 200) { // model may be a transaction client
  const deduped = [...new Map(rows.map((r) => [keyFn(r), r])).values()];
  for (let i = 0; i < deduped.length; i += chunkSize) {
    await model.createMany({ data: deduped.slice(i, i + chunkSize) });
  }
  return deduped.length;
}

// GET /api/masters/summary — row counts for the Reference Data settings tab
router.get('/summary', async (req, res) => {
  const [hsn, sac, pincodes, ifsc] = await Promise.all([
    prisma.taxCode.count({ where: { type: 'HSN' } }),
    prisma.taxCode.count({ where: { type: 'SAC' } }),
    prisma.pinCode.count(),
    prisma.ifscCode.count(),
  ]);
  res.json({ hsn, sac, pincodes, ifsc });
});

// POST /api/masters/tax-codes/import?type=HSN|SAC  (multipart, field name "file")
// CSV columns: code,description,gstRate (gstRate optional)
router.post('/tax-codes/import', requireAdmin, requireSettingsUnlock, uploadFile, async (req, res) => {
  const type = (req.query.type || '').toString().toUpperCase();
  if (type !== 'HSN' && type !== 'SAC') return res.status(400).json({ error: 'type must be HSN or SAC' });
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  let rows;
  try {
    rows = parseCsv(req.file.buffer);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.status ? err.message : `Could not parse CSV: ${err.message}` });
  }

  const data = rows
    .filter((r) => r.code)
    .map((r) => ({
      type,
      code: String(r.code).trim().slice(0, 40),
      description: String(r.description || '').trim().slice(0, 300),
      gstRate: r.gstrate ? Number(r.gstrate) : null,
    }));
  if (data.length === 0) return res.status(400).json({ error: 'No valid rows found (expected a "code" column)' });
  // NaN/Infinity gstRate used to be stored as NULL, silently replacing good
  // reference data with rate-less rows. Reject the file before touching the DB.
  if (data.some((r) => r.gstRate !== null && (!Number.isFinite(r.gstRate) || r.gstRate < 0 || r.gstRate > 1000))) {
    return res.status(400).json({ error: 'Invalid gstRate value in CSV' });
  }

  // Delete+insert atomically: a failure mid-import must not leave the
  // dataset wiped or half-loaded.
  const imported = await prisma.$transaction(async (tx) => {
    await tx.taxCode.deleteMany({ where: { type } });
    return chunkedCreateMany(tx.taxCode, data, (r) => `${r.type}:${r.code}`);
  });
  res.json({ imported, type });
});

// GET /api/masters/tax-codes/search?q=&type=HSN|SAC — typeahead for the product HSN/SAC field
router.get('/tax-codes/search', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  const type = (req.query.type || '').toString().toUpperCase();
  if (!q) return res.json([]);
  const results = await prisma.taxCode.findMany({
    where: {
      ...(type ? { type } : {}),
      OR: [{ code: { startsWith: q } }, { description: { contains: q } }],
    },
    take: 20,
    orderBy: { code: 'asc' },
  });
  res.json(results);
});

// POST /api/masters/pincodes/import (multipart, field name "file")
// CSV columns: pincode,area,district,state
router.post('/pincodes/import', requireAdmin, requireSettingsUnlock, uploadFile, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  let rows;
  try {
    rows = parseCsv(req.file.buffer);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.status ? err.message : `Could not parse CSV: ${err.message}` });
  }

  const data = rows
    .filter((r) => r.pincode)
    .map((r) => ({
      pincode: String(r.pincode).trim().slice(0, 20),
      area: field(r.area, 120),
      district: field(r.district, 120),
      state: field(r.state, 120),
    }));
  if (data.length === 0) return res.status(400).json({ error: 'No valid rows found (expected a "pincode" column)' });

  const imported = await prisma.$transaction(async (tx) => {
    await tx.pinCode.deleteMany({});
    return chunkedCreateMany(tx.pinCode, data, (r) => r.pincode);
  });
  res.json({ imported });
});

// GET /api/masters/pincodes/:pincode — address autofill lookup
router.get('/pincodes/:pincode', async (req, res) => {
  const record = await prisma.pinCode.findUnique({ where: { pincode: req.params.pincode.trim() } });
  if (!record) return res.status(404).json({ error: 'PIN code not found' });
  res.json(record);
});

// POST /api/masters/ifsc/import (multipart, field name "file")
// CSV columns: ifsc,bank,branch,address,district,state
router.post('/ifsc/import', requireAdmin, requireSettingsUnlock, uploadFile, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  let rows;
  try {
    rows = parseCsv(req.file.buffer);
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.status ? err.message : `Could not parse CSV: ${err.message}` });
  }

  const data = rows
    .filter((r) => r.ifsc)
    .map((r) => ({
      ifsc: String(r.ifsc).trim().toUpperCase().slice(0, 20),
      bank: field(r.bank, 160),
      branch: field(r.branch, 160),
      address: field(r.address, 300),
      district: field(r.district, 120),
      state: field(r.state, 120),
    }));
  if (data.length === 0) return res.status(400).json({ error: 'No valid rows found (expected an "ifsc" column)' });

  const imported = await prisma.$transaction(async (tx) => {
    await tx.ifscCode.deleteMany({});
    return chunkedCreateMany(tx.ifscCode, data, (r) => r.ifsc);
  });
  res.json({ imported });
});

// GET /api/masters/ifsc/:code — standalone bank/branch lookup
router.get('/ifsc/:code', async (req, res) => {
  const record = await prisma.ifscCode.findUnique({ where: { ifsc: req.params.code.trim().toUpperCase() } });
  if (!record) return res.status(404).json({ error: 'IFSC code not found' });
  res.json(record);
});

module.exports = router;
