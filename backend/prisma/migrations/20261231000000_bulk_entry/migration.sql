-- Fast Bulk Product Entry idempotency (additive only).
CREATE TABLE "BulkBatch" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "batchKey" TEXT NOT NULL,
    "resultJson" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "BulkBatch_batchKey_key" ON "BulkBatch"("batchKey");
