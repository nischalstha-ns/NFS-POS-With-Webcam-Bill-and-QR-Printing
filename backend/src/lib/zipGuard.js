const { httpError } = require('./http');

const MAX_ENTRIES = 500;
const MAX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

// Backup archives (pos.db + asset images) are legitimately far bigger than
// a workbook, but still bounded: the upload itself is capped at 512 MB, so
// anything inflating past these limits is a bomb, not a shop. Ratio caps
// catch the classic tiny-archive/huge-inflation shape even under the byte
// caps; a real SQLite DB + photos compresses well under 200:1 overall.
const BACKUP_LIMITS = {
  maxEntries: 10_000,
  maxEntryBytes: 512 * 1024 * 1024,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxRatio: 200, // total uncompressed : compressed archive size
  maxEntryRatio: 500, // per entry, only judged above 1 MB uncompressed
  label: 'backup',
};

// A zip is attacker-controlled input, and a small crafted one can inflate
// to gigabytes (zip bomb). Before anything unzips it, read the sizes the
// archive declares in its central directory and refuse one that claims too
// much: entry count, per-entry and total uncompressed bytes, and
// compression ratio. Declared sizes can lie, so callers must also check
// what actually inflated (desktop/datastore.js does) — this gate is what
// stops the inflation from happening at all in the common case.
// Returns { entries, totalBytes } for the caller's post-inflate check.
function assertSafeZip(buffer, limits = {}) {
  const maxEntries = limits.maxEntries ?? MAX_ENTRIES;
  const maxEntryBytes = limits.maxEntryBytes ?? MAX_ENTRY_BYTES;
  const maxTotalBytes = limits.maxTotalBytes ?? MAX_TOTAL_BYTES;
  const maxRatio = limits.maxRatio ?? null;
  const maxEntryRatio = limits.maxEntryRatio ?? null;
  const noun = limits.label === 'backup' ? 'backup' : 'workbook';
  const notZip = () => httpError(
    noun === 'backup' ? 'That file is not a valid NFS-POS backup' : 'That file is not a valid .xlsx workbook',
    400,
  );
  const tooLarge = () => httpError(`That ${noun} is too large to ${noun === 'backup' ? 'restore' : 'import'}`, 400);

  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw notZip();
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0 || buffer.length < eocd + 22) throw notZip();
  const entries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  // ZIP64 markers: sizes live elsewhere and cannot be vetted here — refuse
  // rather than inflate blind. Real backups under the caps never need it.
  if (entries === 0xffff || offset === 0xffffffff) throw tooLarge();
  if (entries > maxEntries) throw httpError(`That ${noun} has too many parts to ${noun === 'backup' ? 'restore' : 'import'}`, 400);

  let total = 0;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw notZip();
    const compressed = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    if (size === 0xffffffff || compressed === 0xffffffff || size > maxEntryBytes) throw tooLarge();
    if (maxEntryRatio && size > 1024 * 1024 && size > Math.max(compressed, 1) * maxEntryRatio) throw tooLarge();
    total += size;
    if (total > maxTotalBytes) throw tooLarge();
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  if (maxRatio && total > Math.max(buffer.length, 1) * maxRatio) throw tooLarge();
  return { entries, totalBytes: total };
}

function assertSafeBackupZip(buffer) {
  return assertSafeZip(buffer, BACKUP_LIMITS);
}

module.exports = { assertSafeZip, assertSafeBackupZip, BACKUP_LIMITS };
