ALTER TABLE "Appointment"
  ADD COLUMN "firstCompletedAt" TIMESTAMPTZ(3),
  ADD COLUMN "completedAt" TIMESTAMPTZ(3),
  ADD COLUMN "payoutManualReview" BOOLEAN NOT NULL DEFAULT false;

UPDATE "Appointment"
SET "payoutManualReview" = true
WHERE "status" = 'COMPLETED';

CREATE INDEX "Appointment_status_completedAt_idx"
  ON "Appointment"("status", "completedAt");

CREATE FUNCTION record_appointment_first_completion()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" = 'COMPLETED' THEN
      NEW."firstCompletedAt" := clock_timestamp();
      NEW."completedAt" := NEW."firstCompletedAt";
    END IF;
  ELSIF NEW."status" = 'COMPLETED' AND OLD."status" <> 'COMPLETED' THEN
    NEW."completedAt" := clock_timestamp();
    NEW."firstCompletedAt" := COALESCE(OLD."firstCompletedAt", NEW."completedAt");
  ELSIF NEW."status" <> 'COMPLETED' THEN
    NEW."completedAt" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER appointment_first_completion
BEFORE INSERT OR UPDATE OF "status" ON "Appointment"
FOR EACH ROW EXECUTE FUNCTION record_appointment_first_completion();
