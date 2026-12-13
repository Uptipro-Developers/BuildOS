-- Contractors are configured by a company. Legacy project-linked contractors
-- inherit the project's owner; unlinked catalogue contractors remain with the
-- original default tenant.
ALTER TABLE "Vendor" ADD COLUMN "companyId" TEXT;
UPDATE "Vendor" v SET "companyId" = p."ownerCompanyId"
FROM "Project" p WHERE p."id" = v."projectId";
UPDATE "Vendor" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Vendor" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Vendor_companyId_createdAt_idx" ON "Vendor"("companyId", "createdAt");
ALTER TABLE "Vendor" ADD CONSTRAINT "Vendor_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
