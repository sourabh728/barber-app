const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { PrismaService } = require('../src/prisma/prisma.service');
const { ApprovalExpiryService, APPROVAL_EXPIRED_REASON } = require('../src/shops/approval-expiry.service');
const { ShopService } = require('../src/shops/shop.service');

async function main() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 10 });
  let prisma;
  try {
    await db.exec(`
      CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','REJECTED');
      CREATE TABLE "Shop" (id TEXT PRIMARY KEY, name TEXT NOT NULL, "ownerId" TEXT NOT NULL);
      CREATE TABLE "Appointment" (
        id TEXT PRIMARY KEY, "shopId" TEXT NOT NULL, "customerId" TEXT,
        "status" "AppointmentStatus" NOT NULL, "isWalkIn" BOOLEAN NOT NULL DEFAULT false,
        "proposedStartTime" TEXT, "createdAt" TIMESTAMP(3) NOT NULL,
        "updatedAt" TIMESTAMP(3) NOT NULL, "cancelReason" TEXT, "cancellationPolicyVersion" TEXT
      );
      INSERT INTO "Shop" VALUES ('shop', 'Example', 'owner');
    `);
    const migration = readFileSync(join(__dirname, '../prisma/migrations/20261214193000_pending_approval_deadline/migration.sql'), 'utf8');
    await db.exec(`SET TIME ZONE 'Asia/Kolkata'`);
    await assert.rejects(() => db.exec(migration), /requires the existing database timezone to be UTC/);
    await db.exec(`SET TIME ZONE 'UTC'`);
    await db.exec(migration);
    await db.exec(`
      SET TIME ZONE 'Asia/Kolkata';
      INSERT INTO "Appointment" (id,"shopId","customerId","status","isWalkIn","proposedStartTime","createdAt","updatedAt")
      VALUES
        ('expired','shop','c1','PENDING',false,NULL,(clock_timestamp() AT TIME ZONE 'UTC') - interval '60.1 seconds',clock_timestamp()),
        ('recent','shop','c2','PENDING',false,NULL,(clock_timestamp() AT TIME ZONE 'UTC') - interval '55 seconds',clock_timestamp()),
        ('responded','shop','c6','PENDING',false,NULL,(clock_timestamp() AT TIME ZONE 'UTC') - interval '55 seconds',clock_timestamp()),
        ('approved','shop','c3','CONFIRMED',false,NULL,(clock_timestamp() AT TIME ZONE 'UTC') - interval '2 minutes',clock_timestamp()),
        ('suggested','shop','c4','PENDING',false,'12:00',(clock_timestamp() AT TIME ZONE 'UTC') - interval '2 minutes',clock_timestamp()),
        ('walkin','shop','c5','PENDING',true,NULL,(clock_timestamp() AT TIME ZONE 'UTC') - interval '2 minutes',clock_timestamp());
      INSERT INTO "Appointment" (id,"shopId","customerId","status","updatedAt")
      VALUES ('new','shop','c7','PENDING',clock_timestamp() AT TIME ZONE 'UTC');
    `);
    await server.start();
    process.env.DATABASE_URL = `postgresql://test:test@${server.getServerConn()}/test`;
    prisma = new PrismaService();
    const newBooking = await prisma.$queryRaw`SELECT "createdAt" FROM "Appointment" WHERE id = 'new'`;
    assert.ok(Math.abs(Date.now() - newBooking[0].createdAt.getTime()) < 5000, 'appointment default must store UTC');
    const notices = [];
    const service = new ApprovalExpiryService(prisma, { create: async (notice) => notices.push(notice) });
    const shop = new ShopService(prisma, {}, {});
    const before = await prisma.$queryRaw`SELECT "status", "updatedAt" FROM "Appointment" WHERE id = 'expired'`;
    await assert.rejects(() => shop.updateAppointmentIfCurrent({
      id: 'expired', status: before[0].status, updatedAt: before[0].updatedAt,
    }, { status: 'CONFIRMED' }), /expired or changed/);
    const timely = await prisma.$queryRaw`SELECT "status", "updatedAt" FROM "Appointment" WHERE id = 'responded'`;
    const guarded = new ShopService({
      $transaction: (fn) => prisma.$transaction((tx) => fn({
        $queryRaw: tx.$queryRaw.bind(tx),
        appointment: {
          update: async () => {
            await tx.$executeRaw`UPDATE "Appointment" SET "status" = 'CONFIRMED' WHERE id = 'responded'`;
            return { id: 'responded' };
          },
        },
      })),
    }, {}, {});
    await guarded.updateAppointmentIfCurrent({
      id: 'responded', status: timely[0].status, updatedAt: timely[0].updatedAt,
    }, { status: 'CONFIRMED' });
    await service.sweep();
    const result = await db.query(`SELECT id, "status", "cancelReason" FROM "Appointment" ORDER BY id`);
    const byId = Object.fromEntries(result.rows.map((row) => [row.id, row]));
    assert.equal(byId.expired.status, 'CANCELLED');
    assert.equal(byId.expired.cancelReason, APPROVAL_EXPIRED_REASON);
    assert.equal(byId.recent.status, 'PENDING');
    assert.equal(byId.new.status, 'PENDING');
    assert.equal(byId.approved.status, 'CONFIRMED');
    assert.equal(byId.responded.status, 'CONFIRMED');
    assert.equal(byId.suggested.status, 'PENDING');
    assert.equal(byId.walkin.status, 'PENDING');
    assert.equal(notices.length, 2);
    await assert.rejects(() => shop.updateAppointmentIfCurrent({
      id: 'expired', status: before[0].status, updatedAt: before[0].updatedAt,
    }, { status: 'CONFIRMED' }), /expired or changed/);
    await service.sweep();
    assert.equal(notices.length, 2);
  } finally {
    if (prisma) await prisma.$disconnect();
    await server.stop();
    await db.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
