-- Construction extras may exist without a project, so they require direct
-- company ownership. Project-linked history inherits its project owner.
ALTER TABLE "ProjectDocument" ADD COLUMN "companyId" TEXT;
UPDATE "ProjectDocument" r SET "companyId" = p."ownerCompanyId" FROM "Project" p WHERE p."id" = r."projectId";
UPDATE "ProjectDocument" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "ProjectDocument" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "ProjectDocument_companyId_createdAt_idx" ON "ProjectDocument"("companyId", "createdAt");
ALTER TABLE "ProjectDocument" ADD CONSTRAINT "ProjectDocument_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ConstructionApproval" ADD COLUMN "companyId" TEXT;
UPDATE "ConstructionApproval" r SET "companyId" = p."ownerCompanyId" FROM "Project" p WHERE p."id" = r."projectId";
UPDATE "ConstructionApproval" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "ConstructionApproval" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "ConstructionApproval_companyId_requestDate_idx" ON "ConstructionApproval"("companyId", "requestDate");
ALTER TABLE "ConstructionApproval" ADD CONSTRAINT "ConstructionApproval_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Timeline" ADD COLUMN "companyId" TEXT;
UPDATE "Timeline" r SET "companyId" = p."ownerCompanyId" FROM "Project" p WHERE p."id" = r."projectId";
UPDATE "Timeline" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Timeline" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Timeline_companyId_createdAt_idx" ON "Timeline"("companyId", "createdAt");
ALTER TABLE "Timeline" ADD CONSTRAINT "Timeline_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkforceAllocation" ADD COLUMN "companyId" TEXT;
UPDATE "WorkforceAllocation" r SET "companyId" = e."companyId" FROM "Employee" e WHERE e."id" = r."employeeId";
UPDATE "WorkforceAllocation" r SET "companyId" = p."ownerCompanyId" FROM "Project" p WHERE p."id" = r."projectId" AND r."companyId" IS NULL;
UPDATE "WorkforceAllocation" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "WorkforceAllocation" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "WorkforceAllocation_companyId_createdAt_idx" ON "WorkforceAllocation"("companyId", "createdAt");
ALTER TABLE "WorkforceAllocation" ADD CONSTRAINT "WorkforceAllocation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
