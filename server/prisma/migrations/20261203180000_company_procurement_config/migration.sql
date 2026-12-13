-- Procurement configuration belongs to the company that owns it.
ALTER TABLE "PaymentTerm" ADD COLUMN "companyId" TEXT;
UPDATE "PaymentTerm" SET "companyId" = 'company_default';
ALTER TABLE "PaymentTerm" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "PaymentTerm_companyId_idx" ON "PaymentTerm"("companyId");
ALTER TABLE "PaymentTerm"
ADD CONSTRAINT "PaymentTerm_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Signatory" ADD COLUMN "companyId" TEXT;
UPDATE "Signatory" s
SET "companyId" = COALESCE(u."companyId", 'company_default')
FROM "User" u
WHERE u."id" = s."userId";
UPDATE "Signatory" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Signatory" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Signatory_companyId_idx" ON "Signatory"("companyId");
ALTER TABLE "Signatory"
ADD CONSTRAINT "Signatory_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
