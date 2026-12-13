ALTER TABLE "ResourcePlan" ADD COLUMN "companyId" TEXT;
UPDATE "ResourcePlan" r SET "companyId" = p."ownerCompanyId" FROM "Project" p WHERE p."id" = r."projectId";
UPDATE "ResourcePlan" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "ResourcePlan" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "ResourcePlan_companyId_createdAt_idx" ON "ResourcePlan"("companyId", "createdAt");
ALTER TABLE "ResourcePlan" ADD CONSTRAINT "ResourcePlan_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
