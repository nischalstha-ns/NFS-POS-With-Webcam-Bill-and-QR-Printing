-- Customer + supplier photos (additive). File name only; bytes live in
-- data/entity-images/ like product photos.
ALTER TABLE "Customer" ADD COLUMN "imageFile" TEXT;
ALTER TABLE "Supplier" ADD COLUMN "imageFile" TEXT;

-- Offline face recognition enrollment (consent-based). Descriptor is
-- AES-256-GCM encrypted at rest (secretBox); separate table so customer
-- list/export payloads never carry it.
CREATE TABLE "CustomerFace" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "customerId" INTEGER NOT NULL,
    "descriptorEnc" TEXT NOT NULL,
    "consentAt" DATETIME NOT NULL,
    "createdById" INTEGER,
    "createdByName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CustomerFace_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CustomerFace_customerId_key" ON "CustomerFace"("customerId");
