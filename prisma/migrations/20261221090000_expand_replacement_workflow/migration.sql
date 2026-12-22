ALTER TYPE "ReplacementStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "ReturnDisposition" ADD VALUE 'COLLECTED_PENDING_DISPOSAL';

ALTER TABLE "ShipmentItem" ADD COLUMN "replacementReservedQuantity" INTEGER NOT NULL DEFAULT 0;
UPDATE "ShipmentItem" AS item
SET "replacementReservedQuantity" = replacement."confirmedQuantity"
FROM "Replacement" AS replacement
WHERE replacement."originalShipmentItemId" = item.id AND replacement.status IN ('CONFIRMED', 'COMPLETED');
ALTER TABLE "ShipmentItem" ADD CONSTRAINT "ShipmentItem_replacement_quantity_check"
CHECK ("replacementReservedQuantity" >= 0 AND "replacementReservedQuantity" <= quantity);

DROP INDEX "Replacement_originalShipmentItemId_key";
CREATE INDEX "Replacement_originalShipmentItemId_idx" ON "Replacement"("originalShipmentItemId");
ALTER TABLE "Replacement" ADD COLUMN "returnProcessedAt" DATE,
ADD COLUMN "returnNote" TEXT,
ADD COLUMN "cancellationReason" TEXT,
ADD COLUMN "cancelledAt" TIMESTAMP(3);
