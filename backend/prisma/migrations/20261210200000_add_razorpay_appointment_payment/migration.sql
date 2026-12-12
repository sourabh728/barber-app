CREATE TYPE "AppointmentPaymentStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'PAID');

ALTER TABLE "Appointment"
ADD COLUMN "paymentStatus" "AppointmentPaymentStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
ADD COLUMN "razorpayOrderId" TEXT,
ADD COLUMN "razorpayPaymentId" TEXT,
ADD COLUMN "paymentAmountPaise" INTEGER;

CREATE UNIQUE INDEX "Appointment_razorpayOrderId_key" ON "Appointment"("razorpayOrderId");
CREATE UNIQUE INDEX "Appointment_razorpayPaymentId_key" ON "Appointment"("razorpayPaymentId");
