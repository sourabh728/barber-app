CREATE TABLE "RouteAccount" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "encryptedDetails" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "state" TEXT NOT NULL DEFAULT 'IN_REVIEW',
  "idempotencyKey" TEXT NOT NULL,
  "creationStartedAt" TIMESTAMP(3),
  "razorpayAccountId" TEXT,
  "razorpayProductId" TEXT,
  "activationStatus" TEXT,
  "verificationStatus" TEXT,
  "verificationVersion" INTEGER NOT NULL DEFAULT 0,
  "rejectionReason" TEXT,
  "matchedAt" TIMESTAMP(3),
  "matchedById" TEXT,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RouteAccount_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RouteAccount_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RouteAccount_ownerId_key" ON "RouteAccount"("ownerId");
CREATE UNIQUE INDEX "RouteAccount_idempotencyKey_key" ON "RouteAccount"("idempotencyKey");
CREATE UNIQUE INDEX "RouteAccount_razorpayAccountId_key" ON "RouteAccount"("razorpayAccountId");
CREATE INDEX "RouteAccount_state_submittedAt_idx" ON "RouteAccount"("state", "submittedAt");

CREATE TABLE "RouteTransfer" (
  "id" TEXT NOT NULL,
  "recipientAccountId" TEXT NOT NULL,
  "recipientOwnerId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "amountPaise" INTEGER NOT NULL,
  "status" TEXT NOT NULL,
  "requestedById" TEXT,
  "cutoffAt" TIMESTAMPTZ(3) NOT NULL,
  "razorpayTransferId" TEXT,
  "failure" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RouteTransfer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RouteTransfer_razorpayTransferId_key" ON "RouteTransfer"("razorpayTransferId");
CREATE INDEX "RouteTransfer_status_createdAt_idx" ON "RouteTransfer"("status", "createdAt");
CREATE INDEX "RouteTransfer_recipientOwnerId_createdAt_idx" ON "RouteTransfer"("recipientOwnerId", "createdAt");

CREATE TABLE "RouteTransferItem" (
  "id" TEXT NOT NULL,
  "transferId" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "amountPaise" INTEGER NOT NULL,
  "paymentId" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "capturedPaise" INTEGER NOT NULL,
  CONSTRAINT "RouteTransferItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RouteTransferItem_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "RouteTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RouteTransferItem_appointmentId_kind_key" ON "RouteTransferItem"("appointmentId", "kind");
CREATE INDEX "RouteTransferItem_transferId_idx" ON "RouteTransferItem"("transferId");

CREATE TABLE "RoutePayoutRun" (
  "cutoffAt" TIMESTAMPTZ(3) NOT NULL,
  "status" TEXT NOT NULL,
  "leaseId" TEXT,
  "startedAt" TIMESTAMP(3),
  "failure" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RoutePayoutRun_pkey" PRIMARY KEY ("cutoffAt")
);
