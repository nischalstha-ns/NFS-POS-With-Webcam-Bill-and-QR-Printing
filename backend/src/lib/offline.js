// Offline / local-first status, backup and staged restore (OFFLINE-001..005).
//
// Honest model: the SQLite file in the data folder IS the shop. There is no
// cloud copy and no sync queue for sales — a sale is durable the moment its
// transaction commits locally (WAL). The only sync that exists is the
// optional branch->hub snapshot push (lib/sync.js), which is a periodic
// full snapshot, not a queue: nothing is "pending" between pushes, and the
// hub view is last-snapshot-wins. Two separate installs never merge; a
// second till must point at the same backend on the LAN (multi-register),
// otherwise the two databases diverge with no conflict resolution.
//
// Backup reuses the desktop datastore format (zip: manifest.json + pos.db
// + asset folders) so a backup taken here restores in the Store edition
// and vice versa. Restore is STAGED: the uploaded file is validated
// (integrity + schema + migration age, via datastore.inspectSource), saved
// beside the data, and applied by applyStagedRestore() at next boot —
// before Prisma opens the database — because replacing a live SQLite file
// under a running process corrupts it. The current data is preserved first
// in backups/pre-import-*.zip by datastore.importInto().
//
// IMPORTANT: this module must not require lib/prisma at top level —
// server.js calls applyStagedRestore() before loading any route/prisma.
const fs = require('fs');
const path = require('path');
const { zipSync } = require('fflate');
const { DATA_DIR } = require('./dataDir');
const datastore = require('../desktop/datastore');
const { systemCheck } = require('./systemCheck');

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'prisma', 'migrations');
const STAGED_FILE = '.restore-staged';
const STAGED_MARKER = '.restore-staged.json';
const ASSET_DIRS = ['signatures', 'product-images', 'payment-qr', 'entity-images'];
const ASSET_FILES = ['display-key'];

// Where the live database actually is. DATABASE_URL wins (Docker sets an
// absolute file: URL into the mounted data folder; tests point it at a
// throwaway file); otherwise the data folder's pos.db.
function dbPath() {
  const url = process.env.DATABASE_URL || '';
  if (url.startsWith('file:')) {
    const p = url.slice('file:'.length).split('?')[0];
    if (path.isAbsolute(p)) return p;
    // Relative file: URLs resolve against the backend working directory
    // (prisma.js default file:./data/pos.db).
    return path.resolve(process.cwd(), p);
  }
  return path.join(DATA_DIR, 'pos.db');
}
const dataDir = () => path.dirname(dbPath());

function lastBackup() {
  const dir = path.join(dataDir(), 'backups');
  try {
    const files = fs.readdirSync(dir)
      .filter((f) => /\.(zip|db)$/.test(f))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(dir, f)).mtime }))
      .sort((a, b) => b.mtime - a.mtime);
    return files.length ? { name: files[0].name, at: files[0].mtime.toISOString() } : null;
  } catch {
    return null;
  }
}

async function offlineStatus() {
  const prisma = require('./prisma');
  const { getSettings } = require('./settings');
  const file = dbPath();
  let dbBytes = null;
  try { dbBytes = fs.statSync(file).size; } catch { /* not created yet */ }
  let integrity = null;
  try {
    const rows = await prisma.$queryRawUnsafe('PRAGMA quick_check');
    integrity = Object.values(rows[0] || {})[0] || null;
  } catch { integrity = 'unknown'; }
  const shop = await getSettings().catch(() => null);
  const staged = fs.existsSync(path.join(dataDir(), STAGED_MARKER));
  return {
    mode: 'local',
    // No cloud, no queue: sales commit to the local DB or not at all.
    syncQueue: 'none',
    pendingSync: 0,
    branchSync: {
      role: shop?.syncRole || 'none',
      lastSyncAt: shop?.syncLastAt ? new Date(shop.syncLastAt).toISOString() : null,
      // Branch push is a periodic snapshot (lib/sync.js), last-snapshot-wins
      // on the hub — not a per-sale queue and not a merge.
      model: shop?.syncRole === 'branch' ? 'snapshot-push' : 'off',
    },
    database: { file: path.basename(file), bytes: dbBytes, integrity },
    lastBackup: lastBackup(),
    restoreStaged: staged,
    system: systemCheck({ dataDir: dataDir(), settings: shop }),
  };
}

// Consistent snapshot of the live DB via VACUUM INTO (safe under WAL while
// the till is running), zipped in the datastore backup format. Also keeps
// a copy in backups/ so "last backup" is real, then returns the zip bytes.
async function createBackupZip() {
  const prisma = require('./prisma');
  const dir = dataDir();
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const tmpDb = path.join(dir, `.backup-${process.pid}-${Date.now()}.db`);
  try {
    await prisma.$executeRawUnsafe(`VACUUM INTO '${tmpDb.replace(/'/g, "''")}'`);
    const entries = {
      'manifest.json': new TextEncoder().encode(JSON.stringify({
        format: 1, app: 'NFS-POS', appVersion: require('../../package.json').version,
        createdAt: new Date().toISOString(), migrations: datastore.summarize(tmpDb).migrations,
      }, null, 2)),
      'pos.db': new Uint8Array(fs.readFileSync(tmpDb)),
    };
    for (const d of ASSET_DIRS) {
      const abs = path.join(DATA_DIR, d);
      if (!fs.existsSync(abs)) continue;
      for (const f of fs.readdirSync(abs)) {
        const fp = path.join(abs, f);
        if (fs.statSync(fp).isFile()) entries[`${d}/${f}`] = new Uint8Array(fs.readFileSync(fp));
      }
    }
    for (const f of ASSET_FILES) {
      const fp = path.join(DATA_DIR, f);
      if (fs.existsSync(fp)) entries[f] = new Uint8Array(fs.readFileSync(fp));
    }
    const zipped = Buffer.from(zipSync(entries, { level: 6 }));
    const kept = path.join(dir, 'backups', `nfs-pos-backup-${stamp}.zip`);
    fs.writeFileSync(kept, zipped);
    return { filename: `nfs-pos-backup-${stamp}.zip`, bytes: zipped };
  } finally {
    fs.rmSync(tmpDb, { force: true });
  }
}

// Validate an uploaded backup (zip or raw .db) without touching live data.
function validateBackup(buffer) {
  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.validate-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(tmp, buffer);
    const result = datastore.inspectSource({ source: tmp, migrationsDir: MIGRATIONS_DIR, scratchDir: dir });
    if (!result.ok) return { ok: false, code: result.code, error: result.message || result.error || 'That file is not a valid NFS-POS backup.' };
    return { ok: true, summary: result.summary };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Validate, then stage for application at next boot. Nothing live changes.
function stageRestore(buffer, stagedBy) {
  const check = validateBackup(buffer);
  if (!check.ok) return check;
  const dir = dataDir();
  fs.writeFileSync(path.join(dir, STAGED_FILE), buffer);
  fs.writeFileSync(path.join(dir, STAGED_MARKER), JSON.stringify({
    stagedAt: new Date().toISOString(), stagedBy: stagedBy || null, summary: check.summary,
  }, null, 2));
  return { ok: true, staged: true, summary: check.summary };
}

function cancelStagedRestore() {
  const dir = dataDir();
  const existed = fs.existsSync(path.join(dir, STAGED_MARKER));
  fs.rmSync(path.join(dir, STAGED_FILE), { force: true });
  fs.rmSync(path.join(dir, STAGED_MARKER), { force: true });
  return existed;
}

// Called from server.js BEFORE routes/prisma load. Applies a staged
// restore (preserving current data in backups/pre-import-*.zip first, via
// datastore.importInto). On failure the marker is renamed aside so boot
// never loops, and the live data is left as importInto left it (it rolls
// back its own partial work).
function applyStagedRestore() {
  const dir = dataDir();
  const marker = path.join(dir, STAGED_MARKER);
  const staged = path.join(dir, STAGED_FILE);
  if (!fs.existsSync(marker) || !fs.existsSync(staged)) return { applied: false };
  try {
    const result = datastore.importInto({
      dataDir: dir, source: staged, migrationsDir: MIGRATIONS_DIR, replace: true,
      appVersion: require('../../package.json').version,
    });
    if (!result.ok) throw new Error(result.message || result.code || 'restore failed');
    // importInto installs pos.db; if the live DB has another name
    // (DATABASE_URL), move the restored file onto it.
    const target = dbPath();
    const installed = path.join(dir, 'pos.db');
    if (path.resolve(target) !== path.resolve(installed) && fs.existsSync(installed)) {
      fs.renameSync(installed, target);
      for (const suffix of ['-wal', '-shm']) fs.rmSync(target + suffix, { force: true });
    }
    fs.rmSync(staged, { force: true });
    fs.rmSync(marker, { force: true });
    console.log('staged restore applied; previous data preserved in backups/');
    return { applied: true, summary: result.summary };
  } catch (err) {
    console.error('staged restore FAILED, live data unchanged:', err.message);
    try { fs.renameSync(marker, `${marker}.failed-${Date.now()}`); } catch { /* ignore */ }
    fs.rmSync(staged, { force: true });
    return { applied: false, error: err.message };
  }
}

module.exports = { offlineStatus, createBackupZip, validateBackup, stageRestore, cancelStagedRestore, applyStagedRestore, dbPath, dataDir };
