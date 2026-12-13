-- Existing environments may already have applied the initial Company
-- migration. Add the full company-profile fields idempotently so the Admin
-- Company Profile page writes to the tenant record rather than only to the
-- legacy singleton.
ALTER TABLE "Company"
ADD COLUMN IF NOT EXISTS "city" TEXT,
ADD COLUMN IF NOT EXISTS "state" TEXT,
ADD COLUMN IF NOT EXISTS "zipCode" TEXT,
ADD COLUMN IF NOT EXISTS "country" TEXT,
ADD COLUMN IF NOT EXISTS "logoUrl" TEXT;

UPDATE "Company" AS company
SET
  "name" = COALESCE(NULLIF(profile."name", ''), company."name"),
  "email" = COALESCE(NULLIF(profile."email", ''), company."email"),
  "phone" = COALESCE(NULLIF(profile."phone", ''), company."phone"),
  "address" = COALESCE(NULLIF(profile."address", ''), company."address"),
  "city" = COALESCE(NULLIF(profile."city", ''), company."city"),
  "state" = COALESCE(NULLIF(profile."state", ''), company."state"),
  "zipCode" = COALESCE(NULLIF(profile."zipCode", ''), company."zipCode"),
  "country" = COALESCE(NULLIF(profile."country", ''), company."country"),
  "logoUrl" = COALESCE(profile."logoUrl", company."logoUrl"),
  "updatedAt" = CURRENT_TIMESTAMP
FROM "CompanyProfile" AS profile
WHERE company."id" = 'company_default' AND profile."id" = 'singleton';

-- Preserve the current administrator's ability to maintain the default
-- company's profile after introducing tenant-scoped company roles.
UPDATE "User"
SET "companyRole" = 'company_admin'
WHERE LOWER("role") IN ('admin', 'administrator', 'super admin', 'super-admin');
