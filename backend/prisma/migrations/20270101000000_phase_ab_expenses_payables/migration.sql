-- Phase A+B (additive only): expenses, supplier payable book, udharo book,
-- exchange validity + advanced-features settings, customer address.
-- Existing rows keep working: exchange validity defaults to 7 days,
-- advanced features default off, purchase orders default to unpaid.

ALTER TABLE "ShopSettings" ADD COLUMN "exchangeValidityDays" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "ShopSettings" ADD COLUMN "advancedFeaturesEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Customer" ADD COLUMN "address" TEXT;
ALTER TABLE "CustomerDuePayment" ADD COLUMN "method" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN "paidAmount" REAL NOT NULL DEFAULT 0;

CREATE TABLE "Expense" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "category" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "note" TEXT,
    "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidFromDrawer" BOOLEAN NOT NULL DEFAULT false,
    "shiftId" INTEGER,
    "createdById" INTEGER,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Expense_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "Expense_date_idx" ON "Expense"("date");
CREATE INDEX "Expense_category_date_idx" ON "Expense"("category", "date");
CREATE INDEX "Expense_shiftId_idx" ON "Expense"("shiftId");

CREATE TABLE "SupplierPayment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "supplierId" INTEGER NOT NULL,
    "purchaseOrderId" INTEGER,
    "amount" REAL NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'CASH',
    "note" TEXT,
    "createdById" INTEGER,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupplierPayment_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SupplierPayment_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "SupplierPayment_supplierId_createdAt_idx" ON "SupplierPayment"("supplierId", "createdAt");
CREATE INDEX "SupplierPayment_purchaseOrderId_idx" ON "SupplierPayment"("purchaseOrderId");
