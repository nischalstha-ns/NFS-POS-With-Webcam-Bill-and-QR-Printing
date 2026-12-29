-- Nepal PAN / VAT billing (additive only): VAT registration flag, bill
-- prefix + starting number, BS-date display, per-fiscal-year bill counter,
-- buyer snapshot + seller PAN/VAT snapshot + cancellation state on
-- invoices, customer PAN, HS-code snapshot on invoice lines.
-- Existing INV- bills are untouched; legacy rows default to COMPLETED.

ALTER TABLE "ShopSettings" ADD COLUMN "vatRegistered" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "billPrefix" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "billStartNumber" INTEGER;
ALTER TABLE "ShopSettings" ADD COLUMN "billStartFiscalYear" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "showBsDate" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "BillCounter" (
    "fiscalYear" TEXT NOT NULL PRIMARY KEY,
    "nextSeq" INTEGER NOT NULL DEFAULT 1
);

ALTER TABLE "Customer" ADD COLUMN "panNumber" TEXT;

ALTER TABLE "Invoice" ADD COLUMN "customerAddress" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "customerPan" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "sellerPan" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "isVatInvoice" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Invoice" ADD COLUMN "fiscalYear" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "billSeq" INTEGER;
ALTER TABLE "Invoice" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'COMPLETED';
ALTER TABLE "Invoice" ADD COLUMN "cancelledAt" DATETIME;
ALTER TABLE "Invoice" ADD COLUMN "cancelledBy" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "cancelReason" TEXT;

ALTER TABLE "InvoiceItem" ADD COLUMN "hsCode" TEXT;
