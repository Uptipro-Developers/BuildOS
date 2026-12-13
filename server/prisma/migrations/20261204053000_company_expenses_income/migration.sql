-- Finance records inherit their project owner where possible. Standalone
-- legacy expenses and income remain with the original default tenant.
ALTER TABLE "Expense" ADD COLUMN "companyId" TEXT;
UPDATE "Expense" e SET "companyId" = p."ownerCompanyId"
FROM "Project" p WHERE p."id" = e."projectId";
UPDATE "Expense" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Expense" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Expense_companyId_date_idx" ON "Expense"("companyId", "date");
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Income" ADD COLUMN "companyId" TEXT;
UPDATE "Income" i SET "companyId" = p."ownerCompanyId"
FROM "Project" p WHERE p."id" = i."projectId";
UPDATE "Income" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Income" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Income_companyId_date_idx" ON "Income"("companyId", "date");
ALTER TABLE "Income" ADD CONSTRAINT "Income_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
