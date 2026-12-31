-- Keep existing rupee values while allowing paise. Sequence breaks timestamp ties.
ALTER TABLE "Order" ALTER COLUMN "price" TYPE DECIMAL(14,2);
ALTER TABLE "Fill" ALTER COLUMN "price" TYPE DECIMAL(14,2);
ALTER TABLE "Fill" ADD COLUMN "sequence" BIGSERIAL NOT NULL;
CREATE UNIQUE INDEX "Fill_sequence_key" ON "Fill"("sequence");
