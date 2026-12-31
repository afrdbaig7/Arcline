ALTER TABLE "Order"
  ADD COLUMN "triggerPrice" DECIMAL(14,2),
  ADD COLUMN "triggeredAt" TIMESTAMP(3),
  ADD COLUMN "displayQty" INTEGER;
