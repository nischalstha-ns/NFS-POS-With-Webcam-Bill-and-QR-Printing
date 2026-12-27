-- Backend Connection settings (Settings > Backend). Additive only:
-- existing shops keep the local provider and no config until an admin saves one.
ALTER TABLE "ShopSettings" ADD COLUMN "backendProvider" TEXT NOT NULL DEFAULT 'local';
ALTER TABLE "ShopSettings" ADD COLUMN "backendConfigEnc" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "backendLastTestAt" DATETIME;
ALTER TABLE "ShopSettings" ADD COLUMN "backendLastTestOk" BOOLEAN;
ALTER TABLE "ShopSettings" ADD COLUMN "backendLastTestDetail" TEXT;
