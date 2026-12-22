ALTER TABLE "ShipmentItem" ADD COLUMN "expiryReviewedQuantity" INTEGER NOT NULL DEFAULT 0;
UPDATE "ShipmentItem" SET "expiryReviewedQuantity" = "replacementReservedQuantity";
ALTER TABLE "ShipmentItem" ADD CONSTRAINT "ShipmentItem_expiry_reviewed_quantity_check"
CHECK ("expiryReviewedQuantity" >= "replacementReservedQuantity");

ALTER TABLE "Replacement" ADD COLUMN "legacyFullExclusion" BOOLEAN NOT NULL DEFAULT false;
UPDATE "Replacement" SET "legacyFullExclusion" = true WHERE status = 'EXCLUDED' AND origin = 'EXPIRY';
