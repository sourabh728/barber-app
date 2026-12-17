ALTER TABLE "Appointment" ADD COLUMN "cancellationPolicyVersion" TEXT;
ALTER TABLE "Appointment" ADD COLUMN "customerCancelledAt" TIMESTAMPTZ(3);

CREATE TABLE "CancellationSettlement" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "shopName" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "policyVersion" TEXT NOT NULL,
  "cancelledAt" TIMESTAMPTZ(3) NOT NULL,
  "penaltyPercent" INTEGER NOT NULL,
  "advancePaise" INTEGER NOT NULL,
  "feesPaise" INTEGER NOT NULL,
  "refundPaise" INTEGER NOT NULL,
  "barberPaise" INTEGER NOT NULL,
  "platformPaise" INTEGER NOT NULL,
  "refundReference" TEXT,
  "refundRecordedAt" TIMESTAMPTZ(3),
  "refundRecordedById" TEXT,
  "barberReference" TEXT,
  "barberRecordedAt" TIMESTAMPTZ(3),
  "barberRecordedById" TEXT,
  CONSTRAINT "CancellationSettlement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CancellationSettlement_appointmentId_key" ON "CancellationSettlement"("appointmentId");
