ALTER TABLE "Supplier" ADD COLUMN "companyId" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN "companyId" TEXT;
ALTER TABLE "GoodsReceipt" ADD COLUMN "companyId" TEXT;
ALTER TABLE "Payment" ADD COLUMN "companyId" TEXT;
ALTER TABLE "PurchaseInvoice" ADD COLUMN "companyId" TEXT;
ALTER TABLE "SentRFQ" ADD COLUMN "companyId" TEXT;
ALTER TABLE "ReceivedQuote" ADD COLUMN "companyId" TEXT;

UPDATE "Supplier" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
UPDATE "PurchaseOrder" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
UPDATE "GoodsReceipt" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
UPDATE "Payment" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
UPDATE "PurchaseInvoice" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
UPDATE "SentRFQ" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;
UPDATE "ReceivedQuote" SET "companyId" = 'company_default' WHERE "companyId" IS NULL;

CREATE INDEX "Supplier_companyId_idx" ON "Supplier"("companyId");
CREATE INDEX "PurchaseOrder_companyId_idx" ON "PurchaseOrder"("companyId");
CREATE INDEX "GoodsReceipt_companyId_idx" ON "GoodsReceipt"("companyId");
CREATE INDEX "Payment_companyId_idx" ON "Payment"("companyId");
CREATE INDEX "PurchaseInvoice_companyId_idx" ON "PurchaseInvoice"("companyId");
CREATE INDEX "SentRFQ_companyId_idx" ON "SentRFQ"("companyId");
CREATE INDEX "ReceivedQuote_companyId_idx" ON "ReceivedQuote"("companyId");
