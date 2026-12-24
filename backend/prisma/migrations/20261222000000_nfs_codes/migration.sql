-- Nodedr POS: permanent, never-reused NFS product codes.
--
-- nfsCode is an admin-only identifier ("NFS-001", ...). It is unique per
-- product and is never reassigned when a product is deleted: a NfsCounter row
-- is a monotonic, append-only sequence that is never rolled back, so the next
-- allocation skips gaps left by deleted products.
--
-- The counter row is the single source of truth, so concurrent creates can't
-- produce a duplicate; the unique index on nfsCode is the final backstop.

ALTER TABLE "Product" ADD COLUMN "nfsCode" TEXT;
CREATE UNIQUE INDEX "Product_nfsCode_key" ON "Product"("nfsCode");

-- Backfill existing products with NFS codes, numbered by id so the mapping is
-- stable. Sequential per row; gaps only ever appear from deletions below.
-- Rowid order (id) keeps this deterministic across runs.
CREATE TEMP TABLE _nfs_backfill AS
SELECT id, printf('NFS-%03d', ROW_NUMBER() OVER (ORDER BY id)) AS code
FROM "Product"
WHERE "nfsCode" IS NULL;

UPDATE "Product"
SET "nfsCode" = (SELECT b.code FROM _nfs_backfill b WHERE b.id = "Product".id)
WHERE id IN (SELECT id FROM _nfs_backfill);

CREATE TABLE "NfsCounter" (
    "id" INTEGER NOT NULL PRIMARY KEY CHECK ("id" = 1),
    "nextSeq" INTEGER NOT NULL
);

-- Seed the counter to one past the highest code we've issued (existing
-- backfilled rows plus any already in the wild), so the next allocation never
-- collides with them.
INSERT INTO "NfsCounter" ("id", "nextSeq")
SELECT 1, COALESCE(MAX(CAST(SUBSTR("nfsCode", 5) AS INTEGER)), 0) + 1
FROM "Product"
WHERE "nfsCode" IS NOT NULL AND "nfsCode" GLOB 'NFS-[0-9][0-9][0-9]';

DROP TABLE _nfs_backfill;
