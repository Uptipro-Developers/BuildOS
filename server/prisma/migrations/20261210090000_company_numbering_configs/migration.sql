ALTER TABLE "NumberingConfig" ADD COLUMN "companyId" TEXT;

UPDATE "NumberingConfig" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;

ALTER TABLE "NumberingConfig" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "NumberingConfig_module_key";
DROP INDEX IF EXISTS "NumberingConfig_app_idx";
CREATE UNIQUE INDEX "NumberingConfig_companyId_module_key" ON "NumberingConfig"("companyId", "module");
CREATE INDEX "NumberingConfig_companyId_app_idx" ON "NumberingConfig"("companyId", "app");
