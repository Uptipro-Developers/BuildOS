-- A company is the tenant boundary. Existing installations are placed in one
-- default company so current users and projects retain their behaviour.
CREATE TABLE "Company" (
    "id" TEXT NOT NULL,
    "companyCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "zipCode" TEXT,
    "country" TEXT,
    "logoUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "subscriptionStatus" TEXT NOT NULL DEFAULT 'not_configured',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Company_companyCode_key" ON "Company"("companyCode");

INSERT INTO "Company" (
    "id", "companyCode", "name", "email", "phone", "address", "city", "state", "zipCode", "country", "logoUrl", "updatedAt"
)
SELECT
    'company_default',
    'CMP-0001',
    COALESCE(NULLIF("name", ''), 'BuildOS Company'),
    NULLIF("email", ''),
    NULLIF("phone", ''),
    NULLIF("address", ''),
    NULLIF("city", ''),
    NULLIF("state", ''),
    NULLIF("zipCode", ''),
    NULLIF("country", ''),
    "logoUrl",
    CURRENT_TIMESTAMP
FROM "CompanyProfile"
WHERE "id" = 'singleton'
ON CONFLICT ("companyCode") DO NOTHING;

INSERT INTO "Company" ("id", "companyCode", "name", "updatedAt")
VALUES ('company_default', 'CMP-0001', 'BuildOS Company', CURRENT_TIMESTAMP)
ON CONFLICT ("companyCode") DO NOTHING;

ALTER TABLE "User"
ADD COLUMN "companyId" TEXT,
ADD COLUMN "companyRole" TEXT NOT NULL DEFAULT 'member',
ADD COLUMN "isPlatformAdmin" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Project" ADD COLUMN "ownerCompanyId" TEXT;

UPDATE "User" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
UPDATE "Project" SET "ownerCompanyId" = 'company_default' WHERE "ownerCompanyId" IS NULL;

CREATE INDEX "User_companyId_idx" ON "User"("companyId");
CREATE INDEX "Project_ownerCompanyId_idx" ON "Project"("ownerCompanyId");

ALTER TABLE "User" ADD CONSTRAINT "User_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Project" ADD CONSTRAINT "Project_ownerCompanyId_fkey"
FOREIGN KEY ("ownerCompanyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "ProjectCompanyShare" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sharingCompanyId" TEXT NOT NULL,
    "receivingCompanyId" TEXT NOT NULL,
    "taskIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'active',
    "sharedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProjectCompanyShare_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProjectCompanyShare_projectId_receivingCompanyId_key"
ON "ProjectCompanyShare"("projectId", "receivingCompanyId");
CREATE INDEX "ProjectCompanyShare_receivingCompanyId_status_idx"
ON "ProjectCompanyShare"("receivingCompanyId", "status");
CREATE INDEX "ProjectCompanyShare_sharingCompanyId_status_idx"
ON "ProjectCompanyShare"("sharingCompanyId", "status");

ALTER TABLE "ProjectCompanyShare" ADD CONSTRAINT "ProjectCompanyShare_projectId_fkey"
FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectCompanyShare" ADD CONSTRAINT "ProjectCompanyShare_sharingCompanyId_fkey"
FOREIGN KEY ("sharingCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectCompanyShare" ADD CONSTRAINT "ProjectCompanyShare_receivingCompanyId_fkey"
FOREIGN KEY ("receivingCompanyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
