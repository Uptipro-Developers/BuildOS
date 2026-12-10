-- Core HR configuration and employee records are company-owned.
ALTER TABLE "Department" ADD COLUMN "companyId" TEXT;
UPDATE "Department" SET "companyId" = 'company_default';
ALTER TABLE "Department" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "Department_name_key";
CREATE UNIQUE INDEX "Department_companyId_name_key" ON "Department"("companyId", "name");
CREATE INDEX "Department_companyId_idx" ON "Department"("companyId");
ALTER TABLE "Department" ADD CONSTRAINT "Department_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Employee" ADD COLUMN "companyId" TEXT;
UPDATE "Employee" e
SET "companyId" = COALESCE(u."companyId", 'company_default')
FROM "User" u
WHERE u."id" = e."userId";
UPDATE "Employee" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Employee" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "Employee_email_key";
CREATE UNIQUE INDEX "Employee_companyId_email_key" ON "Employee"("companyId", "email");
CREATE INDEX "Employee_companyId_status_idx" ON "Employee"("companyId", "status");
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LeaveType" ADD COLUMN "companyId" TEXT;
UPDATE "LeaveType" SET "companyId" = 'company_default';
ALTER TABLE "LeaveType" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "LeaveType_name_key";
CREATE UNIQUE INDEX "LeaveType_companyId_name_key" ON "LeaveType"("companyId", "name");
CREATE INDEX "LeaveType_companyId_idx" ON "LeaveType"("companyId");
ALTER TABLE "LeaveType" ADD CONSTRAINT "LeaveType_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClaimType" ADD COLUMN "companyId" TEXT;
UPDATE "ClaimType" SET "companyId" = 'company_default';
ALTER TABLE "ClaimType" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "ClaimType_name_key";
CREATE UNIQUE INDEX "ClaimType_companyId_name_key" ON "ClaimType"("companyId", "name");
CREATE INDEX "ClaimType_companyId_idx" ON "ClaimType"("companyId");
ALTER TABLE "ClaimType" ADD CONSTRAINT "ClaimType_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve the default company's employment-type setup under the tenant key.
INSERT INTO "SystemSetting" ("key", "value", "updatedAt")
SELECT 'hr-employment-types:company_default', "value", CURRENT_TIMESTAMP
FROM "SystemSetting"
WHERE "key" = 'hr-employment-types'
ON CONFLICT ("key") DO NOTHING;
