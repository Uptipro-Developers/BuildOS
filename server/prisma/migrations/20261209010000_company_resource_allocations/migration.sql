ALTER TABLE "ResourceAllocation" ADD COLUMN "companyId" TEXT;
UPDATE "ResourceAllocation" r SET "companyId" = p."ownerCompanyId" FROM "Project" p WHERE p."id" = r."projectId";
UPDATE "ResourceAllocation" r SET "companyId" = e."companyId" FROM "Employee" e WHERE e."id" = r."workerId" AND r."companyId" IS NULL;
UPDATE "ResourceAllocation" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "ResourceAllocation" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "ResourceAllocation_companyId_startDate_idx" ON "ResourceAllocation"("companyId", "startDate");
ALTER TABLE "ResourceAllocation" ADD CONSTRAINT "ResourceAllocation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
