-- Nepal payments (eSewa / FonePay / generic QR): additive only.
-- Admin-configured merchant QR + account details on the ShopSettings row;
-- all default disabled/empty, existing shops see no change until enabled.
-- AlterTable
ALTER TABLE "ShopSettings" ADD COLUMN "esewaEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "esewaLabel" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "esewaAccountId" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "esewaMerchantName" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "esewaQrFile" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "esewaInstructions" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "fonepayEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "fonepayLabel" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "fonepayAccountId" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "fonepayMerchantName" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "fonepayQrFile" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "fonepayInstructions" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "qrEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ShopSettings" ADD COLUMN "qrLabel" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "qrAccountId" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "qrMerchantName" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "qrQrFile" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "qrInstructions" TEXT;
