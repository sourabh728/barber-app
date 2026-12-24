CREATE TABLE "AppointmentReminder" (
  "id" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "startsAt" TIMESTAMPTZ(3) NOT NULL,
  "recipient" TEXT NOT NULL,
  "notificationId" TEXT NOT NULL,
  "claimedAt" TIMESTAMPTZ(3),
  "sentAt" TIMESTAMPTZ(3),
  CONSTRAINT "AppointmentReminder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppointmentReminder_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "AppointmentReminder_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AppointmentReminder_notificationId_key" ON "AppointmentReminder"("notificationId");
CREATE UNIQUE INDEX "AppointmentReminder_appointmentId_startsAt_recipient_key" ON "AppointmentReminder"("appointmentId", "startsAt", "recipient");
CREATE INDEX "Appointment_status_date_idx" ON "Appointment"("status", "date");
