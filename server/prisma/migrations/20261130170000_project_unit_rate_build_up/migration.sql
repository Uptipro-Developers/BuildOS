ALTER TABLE "ProjectBoqItem"
  ADD COLUMN "costType" TEXT NOT NULL DEFAULT 'material',
  ADD COLUMN "wastagePct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "parentItemId" TEXT;

CREATE INDEX "ProjectBoqItem_parentItemId_idx" ON "ProjectBoqItem"("parentItemId");

ALTER TABLE "ProjectBoqItem"
  ADD CONSTRAINT "ProjectBoqItem_parentItemId_fkey"
  FOREIGN KEY ("parentItemId") REFERENCES "ProjectBoqItem"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
