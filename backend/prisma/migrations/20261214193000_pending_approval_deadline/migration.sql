DO $$
BEGIN
  IF lower(current_setting('TimeZone')) NOT IN ('utc', 'etc/utc', 'gmt', 'etc/gmt', 'uct', 'zulu') THEN
    RAISE EXCEPTION 'Approval deadline migration requires the existing database timezone to be UTC; verify existing appointment timestamps before proceeding.';
  END IF;
END $$;

ALTER TABLE "Appointment" ALTER COLUMN "createdAt"
  SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');

CREATE INDEX "Appointment_pending_approval_createdAt_idx"
  ON "Appointment" ("createdAt")
  WHERE "status" = 'PENDING' AND "customerId" IS NOT NULL
    AND "isWalkIn" = false AND "proposedStartTime" IS NULL;
