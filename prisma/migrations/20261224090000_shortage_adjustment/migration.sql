ALTER TABLE "Order"
  ADD COLUMN "shortageAdjusted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "shortageRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "shortageReason" TEXT;
