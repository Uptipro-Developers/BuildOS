-- ESS/HR operational requests inherit ownership from their employee.
ALTER TABLE "LeaveRequest" ADD COLUMN "companyId" TEXT;
UPDATE "LeaveRequest" r
SET "companyId" = e."companyId"
FROM "Employee" e
WHERE e."id" = r."employeeId";
UPDATE "LeaveRequest" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "LeaveRequest" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "LeaveRequest_companyId_status_createdAt_idx"
ON "LeaveRequest"("companyId", "status", "createdAt");
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Claim" ADD COLUMN "companyId" TEXT;
UPDATE "Claim" c
SET "companyId" = e."companyId"
FROM "Employee" e
WHERE e."id" = c."employeeId";
UPDATE "Claim" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Claim" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Claim_companyId_status_createdAt_idx"
ON "Claim"("companyId", "status", "createdAt");
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
