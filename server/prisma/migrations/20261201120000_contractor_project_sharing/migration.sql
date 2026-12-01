ALTER TABLE "Project"
ADD COLUMN "ownerType" TEXT NOT NULL DEFAULT 'organization',
ADD COLUMN "ownerContractorId" TEXT;

ALTER TABLE "Vendor"
ADD COLUMN "subscriptionStatus" TEXT NOT NULL DEFAULT 'not_configured',
ADD COLUMN "moduleAccess" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "ProjectContractorShare" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "contractorId" TEXT NOT NULL,
    "taskIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'active',
    "sharedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProjectContractorShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectContractorShare_projectId_contractorId_key"
ON "ProjectContractorShare"("projectId", "contractorId");
CREATE INDEX "ProjectContractorShare_contractorId_status_idx"
ON "ProjectContractorShare"("contractorId", "status");
ALTER TABLE "ProjectContractorShare"
ADD CONSTRAINT "ProjectContractorShare_projectId_fkey"
FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
