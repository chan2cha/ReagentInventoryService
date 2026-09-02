BEGIN;

CREATE TYPE "ReceivingOrigin" AS ENUM ('MANUAL', 'IMPORT', 'LEGACY');
CREATE TYPE "ReceivingStatus" AS ENUM ('ACTIVE', 'CANCELLED');

CREATE TABLE "Receiving" (
    "id" TEXT NOT NULL,
    "reagentLotId" TEXT NOT NULL,
    "warehouse" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "receivedDate" TIMESTAMP(3) NOT NULL,
    "memo" TEXT,
    "origin" "ReceivingOrigin" NOT NULL DEFAULT 'MANUAL',
    "status" "ReceivingStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdBy" TEXT,
    "cancelledBy" TEXT,
    "cancellationReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Receiving_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Receiving_quantity_positive_check" CHECK ("quantity" > 0)
);

INSERT INTO "Receiving" (
    "id", "reagentLotId", "warehouse", "quantity", "receivedDate", "memo",
    "origin", "status", "createdBy", "createdAt", "updatedAt"
)
SELECT
    'legacy_' || md5(lot."id"),
    lot."id",
    COALESCE(initial_movement."warehouse", initial_stock."warehouse", 'FINISHED_GOODS'),
    lot."initialQuantity",
    lot."receivedDate",
    lot."memo",
    'LEGACY'::"ReceivingOrigin",
    CASE WHEN lot."isActive" THEN 'ACTIVE'::"ReceivingStatus" ELSE 'CANCELLED'::"ReceivingStatus" END,
    initial_movement."createdBy",
    lot."createdAt",
    lot."updatedAt"
FROM "ReagentLot" lot
LEFT JOIN LATERAL (
    SELECT movement."warehouse", movement."createdBy"
    FROM "StockMovement" movement
    WHERE movement."reagentLotId" = lot."id"
      AND movement."type" = 'IN'::"StockMovementType"
    ORDER BY movement."createdAt" ASC, movement."id" ASC
    LIMIT 1
) initial_movement ON TRUE
LEFT JOIN LATERAL (
    SELECT stock."warehouse"
    FROM "WarehouseStock" stock
    WHERE stock."reagentLotId" = lot."id"
    ORDER BY stock."createdAt" ASC, stock."warehouse" ASC
    LIMIT 1
) initial_stock ON TRUE;

UPDATE "StockMovement" movement
SET "refId" = receiving."id"
FROM "Receiving" receiving
WHERE movement."reagentLotId" = receiving."reagentLotId"
  AND movement."type" = 'IN'::"StockMovementType"
  AND movement."refType" IN ('RECEIVING', 'RECEIVING_IMPORT')
  AND movement."refId" = receiving."reagentLotId";

ALTER TABLE "ReagentLot"
    DROP CONSTRAINT IF EXISTS "ReagentLot_initialQuantity_positive_check",
    ADD CONSTRAINT "ReagentLot_initialQuantity_nonnegative_check" CHECK ("initialQuantity" >= 0);

CREATE INDEX "Receiving_reagentLotId_status_idx" ON "Receiving"("reagentLotId", "status");
CREATE INDEX "Receiving_receivedDate_idx" ON "Receiving"("receivedDate");
CREATE INDEX "Receiving_warehouse_receivedDate_idx" ON "Receiving"("warehouse", "receivedDate");
CREATE INDEX "Receiving_createdBy_idx" ON "Receiving"("createdBy");
CREATE INDEX "Receiving_cancelledBy_idx" ON "Receiving"("cancelledBy");

ALTER TABLE "Receiving"
    ADD CONSTRAINT "Receiving_reagentLotId_fkey"
        FOREIGN KEY ("reagentLotId") REFERENCES "ReagentLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "Receiving_createdBy_fkey"
        FOREIGN KEY ("createdBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "Receiving_cancelledBy_fkey"
        FOREIGN KEY ("cancelledBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
