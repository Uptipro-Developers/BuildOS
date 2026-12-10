INSERT INTO "SystemSetting" ("key", "value", "updatedAt")
SELECT 'admin-settings:company_default', "value", NOW()
FROM "SystemSetting"
WHERE "key" = 'admin-settings'
ON CONFLICT ("key") DO NOTHING;
