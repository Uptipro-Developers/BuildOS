-- Roles are company-owned configuration. Existing roles belong to the legacy
-- default company; every other existing company receives an independent copy
-- so its current users keep the same baseline access after this migration.
ALTER TABLE "AppRole" ADD COLUMN "companyId" TEXT;

UPDATE "AppRole"
SET "companyId" = 'company_default';

-- The old global name constraint must be removed before roles can be copied
-- into another company using the same display names.
DROP INDEX IF EXISTS "AppRole_name_key";

INSERT INTO "AppRole" (
  "id", "companyId", "name", "description", "isSuper",
  "appScope", "inheritedRoles", "createdAt", "updatedAt"
)
SELECT
  'role_' || md5(c."id" || ':' || r."id"),
  c."id",
  r."name",
  r."description",
  r."isSuper",
  r."appScope",
  r."inheritedRoles",
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Company" c
CROSS JOIN "AppRole" r
WHERE c."id" <> 'company_default'
  AND r."companyId" = 'company_default';

ALTER TABLE "AppRole" ALTER COLUMN "companyId" SET NOT NULL;
CREATE UNIQUE INDEX "AppRole_companyId_name_key" ON "AppRole"("companyId", "name");
CREATE INDEX "AppRole_companyId_idx" ON "AppRole"("companyId");

ALTER TABLE "AppRole"
ADD CONSTRAINT "AppRole_companyId_fkey"
FOREIGN KEY ("companyId") REFERENCES "Company"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
