-- NFS-POS: optional size/color/custom product variants (fancy-store clothing).
-- A product with no variant rows sells exactly as before. Variant stock is
-- per-variant; Product.stock remains the total (sum of variants) so every
-- existing stock report keeps working.
CREATE TABLE "ProductVariant" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "productId" INTEGER NOT NULL,
    "size" TEXT,
    "color" TEXT,
    "customName" TEXT,
    "customValue" TEXT,
    "barcode" TEXT,
    "sellingPrice" REAL,
    "stock" REAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ProductVariant_barcode_key" ON "ProductVariant"("barcode");
CREATE INDEX "ProductVariant_productId_idx" ON "ProductVariant"("productId");

ALTER TABLE "InvoiceItem" ADD COLUMN "variantId" INTEGER REFERENCES "ProductVariant"("id");
ALTER TABLE "InvoiceItem" ADD COLUMN "variantLabel" TEXT;
