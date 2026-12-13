ALTER TABLE "ProjectSector" ADD COLUMN "companyId" TEXT;
UPDATE "ProjectSector" SET "companyId" = 'company_default';
ALTER TABLE "ProjectSector" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "ProjectSector_name_key";
CREATE UNIQUE INDEX "ProjectSector_companyId_name_key" ON "ProjectSector"("companyId", "name");
CREATE INDEX "ProjectSector_companyId_idx" ON "ProjectSector"("companyId");
ALTER TABLE "ProjectSector" ADD CONSTRAINT "ProjectSector_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ConstructionSetting" ADD COLUMN "companyId" TEXT;
UPDATE "ConstructionSetting" SET "companyId" = 'company_default';
ALTER TABLE "ConstructionSetting" ALTER COLUMN "companyId" SET NOT NULL;
DROP INDEX IF EXISTS "ConstructionSetting_scope_key";
CREATE UNIQUE INDEX "ConstructionSetting_companyId_scope_key" ON "ConstructionSetting"("companyId", "scope");
CREATE INDEX "ConstructionSetting_companyId_idx" ON "ConstructionSetting"("companyId");
ALTER TABLE "ConstructionSetting" ADD CONSTRAINT "ConstructionSetting_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
