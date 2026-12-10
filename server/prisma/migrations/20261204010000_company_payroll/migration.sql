-- Payroll periods and legacy runs predate tenancy and belong to the default
-- company. Employee-linked inputs and payslips inherit their employee company.
ALTER TABLE "PayrollPeriod" ADD COLUMN "companyId" TEXT;
UPDATE "PayrollPeriod" SET "companyId" = 'company_default';
ALTER TABLE "PayrollPeriod" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "PayrollPeriod_companyId_startDate_idx" ON "PayrollPeriod"("companyId", "startDate");
ALTER TABLE "PayrollPeriod" ADD CONSTRAINT "PayrollPeriod_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PayrollRun" ADD COLUMN "companyId" TEXT;
UPDATE "PayrollRun" r SET "companyId" = COALESCE(p."companyId", 'company_default')
FROM "PayrollPeriod" p WHERE p."id" = r."periodId";
UPDATE "PayrollRun" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "PayrollRun" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "PayrollRun_companyId_year_month_idx" ON "PayrollRun"("companyId", "year", "month");
ALTER TABLE "PayrollRun" ADD CONSTRAINT "PayrollRun_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PayrollInput" ADD COLUMN "companyId" TEXT;
UPDATE "PayrollInput" i SET "companyId" = e."companyId"
FROM "Employee" e WHERE e."id" = i."employeeId";
UPDATE "PayrollInput" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "PayrollInput" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "PayrollInput_companyId_effectiveDate_idx" ON "PayrollInput"("companyId", "effectiveDate");
ALTER TABLE "PayrollInput" ADD CONSTRAINT "PayrollInput_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Payslip" ADD COLUMN "companyId" TEXT;
UPDATE "Payslip" p SET "companyId" = e."companyId"
FROM "Employee" e WHERE e."id" = p."employeeId";
UPDATE "Payslip" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Payslip" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Payslip_companyId_year_month_idx" ON "Payslip"("companyId", "year", "month");
ALTER TABLE "Payslip" ADD CONSTRAINT "Payslip_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
