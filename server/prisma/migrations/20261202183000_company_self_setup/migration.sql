ALTER TABLE "Company" ADD COLUMN "setupToken" TEXT;
ALTER TABLE "Company" ADD COLUMN "setupExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "Company_setupToken_key" ON "Company"("setupToken");
