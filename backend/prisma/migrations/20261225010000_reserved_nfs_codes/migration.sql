-- NFS-POS: NFS codes reserved ahead of product entry (admin sidebar QR).
CREATE TABLE "ReservedNfsCode" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "createdBy" TEXT,
    "usedByProductId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" DATETIME
);
CREATE UNIQUE INDEX "ReservedNfsCode_code_key" ON "ReservedNfsCode"("code");
