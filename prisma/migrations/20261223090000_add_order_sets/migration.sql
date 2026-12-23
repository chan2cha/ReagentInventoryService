CREATE TABLE "OrderSet" (
    "id" TEXT PRIMARY KEY,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX "OrderSet_name_key" ON "OrderSet"("name");

CREATE TABLE "OrderSetItem" (
    "orderSetId" TEXT NOT NULL REFERENCES "OrderSet"("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "allergenId" TEXT NOT NULL REFERENCES "Allergen"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
    "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
    "position" INTEGER NOT NULL,
    PRIMARY KEY ("orderSetId", "allergenId")
);
CREATE INDEX "OrderSetItem_allergenId_idx" ON "OrderSetItem"("allergenId");
