const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

async function main() {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "Appointment" (id TEXT PRIMARY KEY); INSERT INTO "Appointment" VALUES ('old');`);
    await db.exec(readFileSync(join(process.cwd(), 'prisma', 'migrations', '20261217110000_cancellation_policy', 'migration.sql'), 'utf8'));
    const old = await db.query(`SELECT "cancellationPolicyVersion", "customerCancelledAt" FROM "Appointment" WHERE id = 'old'`);
    assert.deepEqual(old.rows, [{ cancellationPolicyVersion: null, customerCancelledAt: null }]);
    await db.exec(`INSERT INTO "CancellationSettlement" ("id", "appointmentId", "paymentId", "shopName", "ownerId", "policyVersion", "cancelledAt", "penaltyPercent", "advancePaise", "feesPaise", "refundPaise", "barberPaise", "platformPaise") VALUES ('s1', 'old', 'p1', 'Shop', 'owner', 'v1', now(), 5, 10000, 600, 9500, 250, 250)`);
    await assert.rejects(() => db.exec(`INSERT INTO "CancellationSettlement" ("id", "appointmentId", "paymentId", "shopName", "ownerId", "policyVersion", "cancelledAt", "penaltyPercent", "advancePaise", "feesPaise", "refundPaise", "barberPaise", "platformPaise") VALUES ('s2', 'old', 'p1', 'Shop', 'owner', 'v1', now(), 5, 10000, 600, 9500, 250, 250)`));
  } finally {
    await db.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
