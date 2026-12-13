-- Finance records and configuration belong to one company. Existing records
-- predate tenancy and therefore remain with the default company.
ALTER TABLE "Transaction" ADD COLUMN "companyId" TEXT;
UPDATE "Transaction" SET "companyId" = 'company_default';
ALTER TABLE "Transaction" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Transaction_companyId_date_idx" ON "Transaction"("companyId", "date");
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "JournalEntry" ADD COLUMN "companyId" TEXT;
UPDATE "JournalEntry" SET "companyId" = 'company_default';
ALTER TABLE "JournalEntry" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "JournalEntry_companyId_date_idx" ON "JournalEntry"("companyId", "date");
ALTER TABLE "JournalEntry" ADD CONSTRAINT "JournalEntry_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChartAccount" ADD COLUMN "companyId" TEXT;
UPDATE "ChartAccount" SET "companyId" = 'company_default';
ALTER TABLE "ChartAccount" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "ChartAccount_code_key";
CREATE UNIQUE INDEX "ChartAccount_companyId_code_key" ON "ChartAccount"("companyId", "code");
CREATE INDEX "ChartAccount_companyId_idx" ON "ChartAccount"("companyId");
ALTER TABLE "ChartAccount" ADD CONSTRAINT "ChartAccount_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BankAccount" ADD COLUMN "companyId" TEXT;
UPDATE "BankAccount" SET "companyId" = 'company_default';
ALTER TABLE "BankAccount" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "BankAccount_companyId_idx" ON "BankAccount"("companyId");
ALTER TABLE "BankAccount" ADD CONSTRAINT "BankAccount_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TaxConfig" ADD COLUMN "companyId" TEXT;
UPDATE "TaxConfig" SET "companyId" = 'company_default';
ALTER TABLE "TaxConfig" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "TaxConfig_companyId_idx" ON "TaxConfig"("companyId");
ALTER TABLE "TaxConfig" ADD CONSTRAINT "TaxConfig_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Preserve existing finance JSON settings for the legacy company while new
-- companies begin with an empty configuration.
INSERT INTO "SystemSetting" ("key", "value", "updatedAt")
SELECT key || ':company_default', value, CURRENT_TIMESTAMP
FROM "SystemSetting"
WHERE key IN (
  'finance-config',
  'finance-scheduled-postings',
  'finance-payment-methods',
  'finance-process-mappings',
  'finance-process-categories',
  'finance-fiscal-years'
)
ON CONFLICT ("key") DO NOTHING;
