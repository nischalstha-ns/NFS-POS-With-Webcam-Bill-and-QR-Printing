const { PrismaClient } = require('@prisma/client');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');

// Prisma 7 requires an explicit driver adapter at runtime instead of
// reading the connection string from schema.prisma (that now only lives
// in prisma.config.js, used by the CLI/Migrate). better-sqlite3 ships
// prebuilt binaries for linux-musl (Alpine), so this needs no native
// build toolchain in the Docker image.
const adapter = new PrismaBetterSqlite3({
  url: process.env.DATABASE_URL || 'file:./data/pos.db', // Store edition: absolute file: URL under NODEDR_DATA_DIR
});

const prisma = new PrismaClient({ adapter });

// SQLite tuning for a busy till: WAL lets reads (dashboard, API) proceed
// while a checkout writes; NORMAL sync is safe under WAL and much faster;
// a busy timeout turns brief lock contention into a short wait, not an error.
// Pragmas are issued once per process — WAL mode is persisted in the DB file.
// Each pragma is attempted independently: at boot this races the first
// real queries, and `synchronous` cannot change inside a transaction —
// one failure must not skip busy_timeout/temp_store (it previously did).
(async () => {
  for (const sql of [
    'PRAGMA journal_mode = WAL',
    'PRAGMA synchronous = NORMAL',
    'PRAGMA busy_timeout = 5000',
    'PRAGMA temp_store = MEMORY',
    // Page cache cap (negative = KiB). Default 8 MiB keeps a 2 GB till
    // comfortable; raise SQLITE_CACHE_KB on bigger machines.
    `PRAGMA cache_size = ${Number(process.env.SQLITE_CACHE_KB) > 0 ? -Math.floor(Number(process.env.SQLITE_CACHE_KB)) : -8000}`,
  ]) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await prisma.$queryRawUnsafe(sql);
        break;
      } catch (err) {
        if (attempt === 2) console.error(`sqlite pragma failed (${sql}):`, err.message);
        else await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
})();

module.exports = prisma;
