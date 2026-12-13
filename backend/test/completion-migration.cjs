const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`
      SET TIME ZONE 'Asia/Kolkata';
      CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED');
      CREATE TABLE "Appointment" (id TEXT PRIMARY KEY, "status" "AppointmentStatus" NOT NULL);
      INSERT INTO "Appointment" VALUES ('old', 'COMPLETED'), ('pending', 'PENDING');
    `);
    await db.exec(readFileSync(join(
      process.cwd(), 'prisma', 'migrations',
      '20261213220000_track_booking_completion_for_payouts', 'migration.sql',
    ), 'utf8'));

    await db.exec(`
      UPDATE "Appointment" SET "status" = 'CANCELLED' WHERE id = 'old';
      UPDATE "Appointment" SET "status" = 'COMPLETED' WHERE id = 'old';
    `);
    const old = await db.query(`SELECT * FROM "Appointment" WHERE id = 'old'`);
    assert.equal(old.rows[0].payoutManualReview, true);

    await db.exec(`UPDATE "Appointment" SET "status" = 'COMPLETED' WHERE id = 'pending'`);
    const first = await db.query(`SELECT * FROM "Appointment" WHERE id = 'pending'`);
    assert.equal(first.rows[0].payoutManualReview, false);
    assert(Math.abs(first.rows[0].completedAt.getTime() - Date.now()) < 10_000);

    await db.exec(`UPDATE "Appointment" SET "status" = 'CANCELLED' WHERE id = 'pending'`);
    const reopened = await db.query(`SELECT * FROM "Appointment" WHERE id = 'pending'`);
    assert.equal(reopened.rows[0].completedAt, null);
    await db.exec(`UPDATE "Appointment" SET "status" = 'COMPLETED' WHERE id = 'pending'`);
    const again = await db.query(`SELECT * FROM "Appointment" WHERE id = 'pending'`);
    assert(again.rows[0].completedAt instanceof Date);
    assert.equal(again.rows[0].firstCompletedAt.getTime(), first.rows[0].firstCompletedAt.getTime());

    await db.exec(`INSERT INTO "Appointment" (id, "status") VALUES ('new', 'COMPLETED')`);
    const inserted = await db.query(`SELECT * FROM "Appointment" WHERE id = 'new'`);
    assert(inserted.rows[0].completedAt instanceof Date);
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
