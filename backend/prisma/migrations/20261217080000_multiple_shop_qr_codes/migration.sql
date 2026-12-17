DROP INDEX "ShopQrCode_shopId_key";
CREATE INDEX "ShopQrCode_shopId_idx" ON "ShopQrCode"("shopId");
