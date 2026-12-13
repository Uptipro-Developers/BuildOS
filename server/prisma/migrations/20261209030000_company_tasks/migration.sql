ALTER TABLE "Task" ADD COLUMN "companyId" TEXT;
UPDATE "Task" t SET "companyId" = p."ownerCompanyId" FROM "Project" p WHERE p."id" = t."projectId";
UPDATE "Task" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
ALTER TABLE "Task" ALTER COLUMN "companyId" SET NOT NULL;
CREATE INDEX "Task_companyId_createdAt_idx" ON "Task"("companyId", "createdAt");
ALTER TABLE "Task" ADD CONSTRAINT "Task_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
