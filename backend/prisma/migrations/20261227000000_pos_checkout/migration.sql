-- Smart POS Checkout: additive only (nullable column + new table/indexes).
-- Invoice.checkoutKey makes a retried POS checkout return the original
-- invoice; InvoicePayment records split-tender allocations (and one row
-- for ordinary single-method sales).
-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN "checkoutKey" TEXT;

-- CreateTable
CREATE TABLE "InvoicePayment" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "invoiceId" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InvoicePayment_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_checkoutKey_key" ON "Invoice"("checkoutKey");

-- CreateIndex
CREATE INDEX "InvoicePayment_invoiceId_idx" ON "InvoicePayment"("invoiceId");
