-- Area 3 inventory / credit (udharo) / sales (additive only):
-- per-product + per-variant low-stock thresholds and damaged stock,
-- customer credit limit + due days, invoice due date, stock movement
-- history, physical stock-count sessions, credit adjustments, held carts.
-- No existing column is altered or dropped; legacy rows take defaults.

ALTER TABLE "Product" ADD COLUMN "lowStockThreshold" REAL;
ALTER TABLE "Product" ADD COLUMN "damagedStock" REAL NOT NULL DEFAULT 0;

ALTER TABLE "ProductVariant" ADD COLUMN "damagedStock" REAL NOT NULL DEFAULT 0;
ALTER TABLE "ProductVariant" ADD COLUMN "lowStockThreshold" REAL;

ALTER TABLE "Customer" ADD COLUMN "creditLimit" REAL;
ALTER TABLE "Customer" ADD COLUMN "creditDueDays" INTEGER;

ALTER TABLE "CustomerDuePayment" ADD COLUMN "createdById" INTEGER;
ALTER TABLE "CustomerDuePayment" ADD COLUMN "createdByName" TEXT;
CREATE INDEX "CustomerDuePayment_customerId_createdAt_idx" ON "CustomerDuePayment"("customerId", "createdAt");

ALTER TABLE "Invoice" ADD COLUMN "dueDate" DATETIME;

CREATE TABLE "StockMovement" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "productId" INTEGER,
    "productName" TEXT NOT NULL,
    "variantId" INTEGER,
    "variantLabel" TEXT,
    "type" TEXT NOT NULL,
    "quantityDelta" REAL NOT NULL,
    "previousStock" REAL NOT NULL,
    "newStock" REAL NOT NULL,
    "previousVariantStock" REAL,
    "newVariantStock" REAL,
    "damagedDelta" REAL NOT NULL DEFAULT 0,
    "reason" TEXT,
    "referenceType" TEXT,
    "referenceId" INTEGER,
    "referenceLabel" TEXT,
    "userId" INTEGER,
    "userName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "StockMovement_productId_createdAt_idx" ON "StockMovement"("productId", "createdAt");
CREATE INDEX "StockMovement_type_createdAt_idx" ON "StockMovement"("type", "createdAt");
CREATE INDEX "StockMovement_createdAt_idx" ON "StockMovement"("createdAt");

CREATE TABLE "StockCountSession" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "createdById" INTEGER,
    "createdByName" TEXT,
    "completedById" INTEGER,
    "completedByName" TEXT,
    "completedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "StockCountSession_status_createdAt_idx" ON "StockCountSession"("status", "createdAt");

CREATE TABLE "StockCountLine" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "sessionId" INTEGER NOT NULL,
    "productId" INTEGER,
    "productName" TEXT NOT NULL,
    "variantId" INTEGER,
    "variantLabel" TEXT,
    "expectedStock" REAL NOT NULL,
    "countedStock" REAL,
    "applied" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "StockCountLine_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "StockCountSession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "StockCountLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "StockCountLine_sessionId_idx" ON "StockCountLine"("sessionId");
CREATE INDEX "StockCountLine_productId_idx" ON "StockCountLine"("productId");

CREATE TABLE "CustomerCreditAdjustment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "customerId" INTEGER NOT NULL,
    "amount" REAL NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" INTEGER,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerCreditAdjustment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "CustomerCreditAdjustment_customerId_createdAt_idx" ON "CustomerCreditAdjustment"("customerId", "createdAt");

CREATE TABLE "HeldCart" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "customerName" TEXT,
    "customerPhone" TEXT,
    "itemsJson" TEXT NOT NULL,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "estimatedTotal" REAL NOT NULL DEFAULT 0,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "expiresAt" DATETIME NOT NULL,
    "createdById" INTEGER,
    "createdByName" TEXT,
    "resumedById" INTEGER,
    "resumedByName" TEXT,
    "resumedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "HeldCart_status_expiresAt_idx" ON "HeldCart"("status", "expiresAt");
CREATE INDEX "HeldCart_createdById_status_idx" ON "HeldCart"("createdById", "status");
