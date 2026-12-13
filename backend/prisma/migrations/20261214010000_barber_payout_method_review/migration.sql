CREATE TYPE "PayoutReviewStatus" AS ENUM ('NOT_SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED');

CREATE TABLE "BarberPayoutMethod" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "accountName" TEXT,
  "upiId" TEXT,
  "status" "PayoutReviewStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "revision" INTEGER NOT NULL DEFAULT 0,
  "rejectionReason" TEXT,
  "submittedAt" TIMESTAMP(3),
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "reminderSentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BarberPayoutMethod_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BarberPayoutMethod_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "BarberPayoutMethod_ownerId_key" ON "BarberPayoutMethod"("ownerId");
CREATE INDEX "BarberPayoutMethod_status_submittedAt_idx" ON "BarberPayoutMethod"("status", "submittedAt");
