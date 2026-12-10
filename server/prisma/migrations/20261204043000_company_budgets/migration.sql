-- Budgets inherit the owning project company. Department/unlinked legacy
-- budgets remain with the original default tenant.
ALTER TABLE "Budget" ADD COLUMN "companyId" TEXT;
UPDATE "Budget" b SET "companyId" = p."ownerCompanyId"
FROM "Project" p WHERE p."id" = b."projectId";
UPDATE "Budget" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Budget" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Budget_companyId_createdAt_idx" ON "Budget"("companyId", "createdAt");
ALTER TABLE "Budget" ADD CONSTRAINT "Budget_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
