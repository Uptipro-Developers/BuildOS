-- Existing directors belonged to the legacy/default company. New companies
-- start with an empty leadership list and manage their own records.
ALTER TABLE "Director" ADD COLUMN "companyId" TEXT;

UPDATE "Director"
SET "companyId" = 'company_default';

ALTER TABLE "Director" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Director_companyId_sequence_idx" ON "Director"("companyId", "sequence");

ALTER TABLE "Director"
ADD CONSTRAINT "Director_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
