-- Attendance and appraisal records inherit ownership from their linked
-- employee. Project-only and otherwise unlinked legacy rows belong to the
-- owning project company, then fall back to the original default tenant.
ALTER TABLE "AttendanceRecord" ADD COLUMN "companyId" TEXT;
UPDATE "AttendanceRecord" a SET "companyId" = e."companyId"
FROM "Employee" e WHERE e."id" = a."employeeId";
UPDATE "AttendanceRecord" a SET "companyId" = p."ownerCompanyId"
FROM "Project" p WHERE p."id" = a."projectId" AND a."companyId" IS NULL;
UPDATE "AttendanceRecord" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "AttendanceRecord" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "AttendanceRecord_companyId_date_idx" ON "AttendanceRecord"("companyId", "date");
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Appraisal" ADD COLUMN "companyId" TEXT;
UPDATE "Appraisal" a SET "companyId" = e."companyId"
FROM "Employee" e WHERE e."id" = a."employeeId";
UPDATE "Appraisal" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Appraisal" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Appraisal_companyId_reviewDate_idx" ON "Appraisal"("companyId", "reviewDate");
ALTER TABLE "Appraisal" ADD CONSTRAINT "Appraisal_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
