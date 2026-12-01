CREATE TABLE "StoreGrnCopy" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "movementReference" TEXT NOT NULL,
    "movementType" TEXT NOT NULL,
    "copyType" TEXT NOT NULL,
    "storeId" TEXT,
    "storeName" TEXT NOT NULL,
    "counterpartName" TEXT,
    "items" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "dueAt" TIMESTAMP(3),
    "acknowledgedBy" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StoreGrnCopy_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StoreGrnCopy_reference_key" ON "StoreGrnCopy"("reference");
CREATE INDEX "StoreGrnCopy_storeId_status_createdAt_idx" ON "StoreGrnCopy"("storeId", "status", "createdAt");
CREATE INDEX "StoreGrnCopy_movementReference_copyType_idx" ON "StoreGrnCopy"("movementReference", "copyType");
ALTER TABLE "StoreGrnCopy" ADD CONSTRAINT "StoreGrnCopy_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
