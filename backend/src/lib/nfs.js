// NFS product codes: a permanent, never-reused sequential identifier in the
// "NFS-001" format, plus helpers to render it as a barcode / QR label.
//
// Allocation is atomic: a single conditional UPDATE on the NfsCounter row
// claims the next number. Because the counter is never rolled back and a
// product's nfsCode is unique and never edited on delete, an identifier that
// was ever issued is never handed out twice — not even after the product is
// removed. Gaps are expected and correct.
const prisma = require('./prisma');

const PREFIX = 'NFS';
const PAD = 3;

const formatNfs = (seq) => `${PREFIX}-${String(seq).padStart(PAD, '0')}`;

// Ensure the single counter row exists (self-healing; the migration seeds it).
async function ensureCounter(client = prisma) {
  await client.$executeRaw`INSERT INTO "NfsCounter" ("id", "nextSeq") SELECT 1, 1 WHERE NOT EXISTS (SELECT 1 FROM "NfsCounter" WHERE "id" = 1)`;
}

async function allocateNfsCode(tx = prisma) {
  await ensureCounter(tx);
  const counter = await tx.$queryRaw`
    UPDATE "NfsCounter"
    SET "nextSeq" = "nextSeq" + 1
    WHERE "id" = 1
    RETURNING "nextSeq" - 1 AS seq
  `;
  const seq = Number(counter[0]?.seq);
  if (!Number.isFinite(seq)) throw new Error('NFS counter unavailable');
  return formatNfs(seq);
}

// Fill NFS codes in for any product that predates the column (e.g. restored
// backup) — idempotent. Returns the count allocated.
async function backfillNfs() {
  return prisma.$transaction(async (tx) => {
    const missing = await tx.product.findMany({
      where: { nfsCode: null },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (missing.length === 0) return 0;
    let n = 0;
    for (const p of missing) {
      await tx.product.update({ where: { id: p.id }, data: { nfsCode: await allocateNfsCode(tx) } });
      n++;
    }
    return n;
  });
}

module.exports = { PREFIX, PAD, formatNfs, allocateNfsCode, backfillNfs };
