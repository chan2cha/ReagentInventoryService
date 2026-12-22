BEGIN;

ALTER TABLE "Shipment" ADD COLUMN "shipmentDate" DATE;

-- Historical shippedAt timestamps have been displayed in Korean time.
UPDATE "Shipment"
SET "shipmentDate" = ("shippedAt" + INTERVAL '9 hours')::date;

ALTER TABLE "Shipment"
    ALTER COLUMN "shipmentDate" SET NOT NULL,
    ALTER COLUMN "shipmentDate" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Seoul')::date;

CREATE INDEX "Shipment_shipmentDate_idx" ON "Shipment"("shipmentDate");

COMMIT;
