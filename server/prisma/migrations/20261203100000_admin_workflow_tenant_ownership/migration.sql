ALTER TABLE "ApprovalWorkflow" ADD COLUMN "companyId" TEXT;
ALTER TABLE "WorkflowInstance" ADD COLUMN "companyId" TEXT;
ALTER TABLE "ApprovalRequest" ADD COLUMN "companyId" TEXT;

UPDATE "ApprovalWorkflow" SET "companyId"='company_default' WHERE "companyId" IS NULL;
UPDATE "WorkflowInstance" SET "companyId"='company_default' WHERE "companyId" IS NULL;
UPDATE "ApprovalRequest" SET "companyId"='company_default' WHERE "companyId" IS NULL;

DROP INDEX IF EXISTS "ApprovalWorkflow_name_key";
CREATE UNIQUE INDEX "ApprovalWorkflow_companyId_name_key" ON "ApprovalWorkflow"("companyId", "name");
CREATE INDEX "ApprovalWorkflow_companyId_idx" ON "ApprovalWorkflow"("companyId");
CREATE INDEX "WorkflowInstance_companyId_idx" ON "WorkflowInstance"("companyId");
CREATE INDEX "ApprovalRequest_companyId_idx" ON "ApprovalRequest"("companyId");
