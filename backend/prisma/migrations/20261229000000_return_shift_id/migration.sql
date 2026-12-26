ALTER TABLE "Return" ADD COLUMN "shiftId" INTEGER;
CREATE INDEX "Return_shiftId_idx" ON "Return"("shiftId");
