-- Unique QR per physical piece (additive, audit 64).
CREATE TABLE "UnitCode" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "productId" INTEGER NOT NULL,
    "variantId" INTEGER,
    "sequence" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "invoiceItemId" INTEGER,
    "soldAt" DATETIME,
    "returnedAt" DATETIME,
    "printedAt" DATETIME,
    "batchId" TEXT,
    "createdBy" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UnitCode_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UnitCode_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "UnitCode_invoiceItemId_fkey" FOREIGN KEY ("invoiceItemId") REFERENCES "InvoiceItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "UnitCode_code_key" ON "UnitCode"("code");
CREATE UNIQUE INDEX "UnitCode_productId_sequence_key" ON "UnitCode"("productId", "sequence");
CREATE INDEX "UnitCode_productId_status_idx" ON "UnitCode"("productId", "status");
CREATE INDEX "UnitCode_variantId_status_idx" ON "UnitCode"("variantId", "status");
CREATE INDEX "UnitCode_invoiceItemId_idx" ON "UnitCode"("invoiceItemId");
CREATE INDEX "UnitCode_status_idx" ON "UnitCode"("status");
