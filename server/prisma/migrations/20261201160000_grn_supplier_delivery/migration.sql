CREATE TABLE "GoodsReceiptDeliveryLog" (
    "id" TEXT NOT NULL,
    "goodsReceiptId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "sentBy" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GoodsReceiptDeliveryLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GoodsReceiptDeliveryLog_goodsReceiptId_sentAt_idx"
ON "GoodsReceiptDeliveryLog"("goodsReceiptId", "sentAt");

ALTER TABLE "GoodsReceiptDeliveryLog"
ADD CONSTRAINT "GoodsReceiptDeliveryLog_goodsReceiptId_fkey"
FOREIGN KEY ("goodsReceiptId") REFERENCES "GoodsReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
