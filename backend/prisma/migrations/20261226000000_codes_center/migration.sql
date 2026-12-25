-- NFS-POS Codes Center: additive only (new tables/indexes; no existing table altered).
-- Product.nfsCode remains canonical; ProductCode mirrors it (lazy backfill).
-- CreateTable
CREATE TABLE "ProductCode" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "productId" INTEGER,
    "type" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProductCode_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CodeVersion" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "productCodeId" INTEGER,
    "productId" INTEGER,
    "type" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "reason" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CodeVersion_productCodeId_fkey" FOREIGN KEY ("productCodeId") REFERENCES "ProductCode" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CodeHistory" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "action" TEXT NOT NULL,
    "productId" INTEGER,
    "productCodeId" INTEGER,
    "printJobId" INTEGER,
    "batchId" TEXT,
    "type" TEXT,
    "value" TEXT,
    "productName" TEXT,
    "sku" TEXT,
    "nfsCode" TEXT,
    "printerKey" TEXT,
    "status" TEXT,
    "quantity" INTEGER,
    "detailsJson" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CodeHistory_productCodeId_fkey" FOREIGN KEY ("productCodeId") REFERENCES "ProductCode" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "CodeHistory_printJobId_fkey" FOREIGN KEY ("printJobId") REFERENCES "PrintJob" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PrintTemplate" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'both',
    "layoutJson" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isSeed" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PrintJob" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "idempotencyKey" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "output" TEXT NOT NULL DEFAULT 'pdf',
    "mode" TEXT NOT NULL DEFAULT 'both',
    "printerKey" TEXT,
    "templateId" INTEGER,
    "layoutJson" TEXT NOT NULL,
    "batchId" TEXT,
    "totalItems" INTEGER NOT NULL DEFAULT 0,
    "totalLabels" INTEGER NOT NULL DEFAULT 0,
    "completedLabels" INTEGER NOT NULL DEFAULT 0,
    "failedLabels" INTEGER NOT NULL DEFAULT 0,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    CONSTRAINT "PrintJob_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "PrintTemplate" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PrintJobItem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "jobId" INTEGER NOT NULL,
    "productId" INTEGER,
    "productCodeId" INTEGER,
    "productName" TEXT NOT NULL,
    "sku" TEXT,
    "nfsCode" TEXT,
    "barcodeType" TEXT,
    "barcodeValue" TEXT,
    "qrPayload" TEXT,
    "price" REAL,
    "variantLabel" TEXT,
    "copies" INTEGER NOT NULL DEFAULT 1,
    "barcode" BOOLEAN NOT NULL DEFAULT true,
    "qr" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PrintJobItem_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "PrintJob" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PrintJobItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Printer" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "language" TEXT,
    "capabilitiesJson" TEXT,
    "lastSeenAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "PrintSetting" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE INDEX "ProductCode_productId_idx" ON "ProductCode"("productId");

-- CreateIndex
CREATE INDEX "ProductCode_status_idx" ON "ProductCode"("status");

-- CreateIndex
CREATE INDEX "ProductCode_type_idx" ON "ProductCode"("type");

-- CreateIndex
CREATE INDEX "ProductCode_productId_status_idx" ON "ProductCode"("productId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ProductCode_type_value_key" ON "ProductCode"("type", "value");

-- CreateIndex
CREATE INDEX "CodeVersion_productCodeId_idx" ON "CodeVersion"("productCodeId");

-- CreateIndex
CREATE INDEX "CodeVersion_productId_idx" ON "CodeVersion"("productId");

-- CreateIndex
CREATE INDEX "CodeHistory_action_idx" ON "CodeHistory"("action");

-- CreateIndex
CREATE INDEX "CodeHistory_productId_idx" ON "CodeHistory"("productId");

-- CreateIndex
CREATE INDEX "CodeHistory_productCodeId_idx" ON "CodeHistory"("productCodeId");

-- CreateIndex
CREATE INDEX "CodeHistory_printJobId_idx" ON "CodeHistory"("printJobId");

-- CreateIndex
CREATE INDEX "CodeHistory_batchId_idx" ON "CodeHistory"("batchId");

-- CreateIndex
CREATE INDEX "CodeHistory_createdAt_idx" ON "CodeHistory"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PrintTemplate_name_key" ON "PrintTemplate"("name");

-- CreateIndex
CREATE UNIQUE INDEX "PrintJob_idempotencyKey_key" ON "PrintJob"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PrintJob_status_idx" ON "PrintJob"("status");

-- CreateIndex
CREATE INDEX "PrintJob_createdAt_idx" ON "PrintJob"("createdAt");

-- CreateIndex
CREATE INDEX "PrintJob_printerKey_idx" ON "PrintJob"("printerKey");

-- CreateIndex
CREATE INDEX "PrintJobItem_jobId_idx" ON "PrintJobItem"("jobId");

-- CreateIndex
CREATE INDEX "PrintJobItem_productId_idx" ON "PrintJobItem"("productId");

-- CreateIndex
CREATE INDEX "PrintJobItem_status_idx" ON "PrintJobItem"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Printer_key_key" ON "Printer"("key");

