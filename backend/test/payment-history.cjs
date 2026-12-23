const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { PrismaService } = require('../src/prisma/prisma.service');
const { AdminService } = require('../src/admin/admin.service');
const { ConfigService } = require('@nestjs/config');
const { ShopService } = require('../src/shops/shop.service');
const { ShopController } = require('../src/shops/shop.controller');
const { ROLES_KEY } = require('../src/auth/decorators/roles.decorator');
const { UserRole } = require('../generated/prisma/enums');
const { GUARDS_METADATA } = require('@nestjs/common/constants');
const { JwtAuthGuard } = require('../src/auth/guards/jwt-auth.guard');
const { RolesGuard } = require('../src/auth/guards/roles.guard');

async function main() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 10 });
  let prisma;
  try {
    await db.exec(`
      CREATE TYPE "AppointmentPaymentStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'PAID');
      CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'REJECTED');
      CREATE TABLE "Shop" (id TEXT PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL);
      CREATE TABLE "Appointment" (
        id TEXT PRIMARY KEY, "shopId" TEXT NOT NULL REFERENCES "Shop"(id),
        "customerName" TEXT NOT NULL, "paymentStatus" "AppointmentPaymentStatus" NOT NULL,
        "isWalkIn" BOOLEAN NOT NULL, "paymentAdvancePaise" INTEGER,
        "paymentAmountPaise" INTEGER, "razorpayPaymentId" TEXT,
        "createdAt" TIMESTAMP NOT NULL, date DATE NOT NULL, "startTime" TEXT NOT NULL,
        "endTime" TEXT NOT NULL, status "AppointmentStatus" NOT NULL
      );
      INSERT INTO "Shop" VALUES ('paid-shop', 'Paid shop', 'Pune'), ('walk-shop', 'Walk shop', 'Pune');
      INSERT INTO "Appointment" VALUES
        ('paid', 'paid-shop', 'Customer', 'PAID', false, 5000, 5323, 'pay_test', '2026-12-20 10:00', '2026-12-25', '10:00', '10:30', 'CONFIRMED'),
        ('walk', 'walk-shop', 'Walk in', 'PAID', true, 6000, 6323, 'pay_walk', '2026-12-20 10:00', '2026-12-25', '10:00', '10:30', 'COMPLETED'),
        ('pending', 'paid-shop', 'Pending', 'PENDING', false, 7000, 7323, NULL, '2026-12-20 10:00', '2026-12-25', '10:00', '10:30', 'PENDING');
      ALTER TABLE "Shop" ADD COLUMN "ownerId" TEXT NOT NULL DEFAULT 'owner';
      ALTER TABLE "Appointment" ADD COLUMN "completedAt" TIMESTAMP,
        ADD COLUMN "payoutManualReview" BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN "razorpayOrderId" TEXT,
        ADD COLUMN "paymentPlatformFeePaise" INTEGER,
        ADD COLUMN "serviceName" TEXT NOT NULL DEFAULT 'Haircut';
      UPDATE "Shop" SET "ownerId" = 'other-owner' WHERE id = 'walk-shop';
      INSERT INTO "Appointment" (id, "shopId", "customerName", "paymentStatus", "isWalkIn",
        "paymentAdvancePaise", "createdAt", date, "startTime", "endTime", status)
        VALUES ('other', 'walk-shop', 'Other customer', 'PAID', false, 5000,
          '2026-12-20 10:00', '2026-12-25', '10:00', '10:30', 'COMPLETED');
      CREATE TABLE "RouteTransfer" (id TEXT PRIMARY KEY, status TEXT NOT NULL, "createdAt" TIMESTAMP NOT NULL);
      CREATE TABLE "RouteTransferItem" (id TEXT PRIMARY KEY, "appointmentId" TEXT NOT NULL, kind TEXT NOT NULL, "amountPaise" INTEGER NOT NULL, "transferId" TEXT NOT NULL REFERENCES "RouteTransfer"(id));
      CREATE TABLE "CancellationSettlement" (id TEXT PRIMARY KEY, "appointmentId" TEXT NOT NULL UNIQUE,
        "ownerId" TEXT NOT NULL, "barberPaise" INTEGER NOT NULL, "barberRecordedAt" TIMESTAMP);
    `);
    await db.exec(readFileSync(join(process.cwd(), 'prisma', 'migrations', '20261223130000_payment_confirmation_time', 'migration.sql'), 'utf8'));
    await server.start();
    process.env.DATABASE_URL = `postgresql://test:test@${server.getServerConn()}/test`;
    prisma = new PrismaService();
    const service = new AdminService(prisma, new ConfigService());
    assert.deepEqual(await service.listPaymentHistoryShops(), [
      { id: 'paid-shop', name: 'Paid shop', city: 'Pune', paymentCount: 1 },
      { id: 'walk-shop', name: 'Walk shop', city: 'Pune', paymentCount: 1 },
    ]);
    const history = await service.getShopPaymentHistory('paid-shop', 0);
    assert.equal(history.bookings.length, 1);
    assert.equal(history.bookings[0].id, 'paid');
    assert.equal(history.bookings[0].paymentAdvancePaise, 5000);
    assert.equal(history.bookings[0].paymentConfirmedAt, null);
    assert.deepEqual((await service.getShopPaymentHistory('walk-shop', 0)).bookings.map((row) => row.id), ['other']);
    const barberService = new ShopService(prisma, {}, {});
    assert.deepEqual(Reflect.getMetadata(ROLES_KEY, ShopController.prototype.getMyPaymentHistory), [UserRole.BARBER]);
    assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, ShopController.prototype.getMyPaymentHistory), [JwtAuthGuard, RolesGuard]);
    let barberHistory = await barberService.getMyPaymentHistory('owner', 0);
    assert.deepEqual(barberHistory.bookings.map((row) => row.id), ['paid']);
    assert.equal(barberHistory.bookings[0].settlementStatus, 'UNSETTLED');
    assert.deepEqual((await barberService.getMyPaymentHistory('other-owner', 0)).bookings.map((row) => row.id), ['other']);
    assert.deepEqual((await barberService.getMyPaymentHistory('unknown', 0)).bookings, []);
    await assert.rejects(() => barberService.getMyPaymentHistory('owner', -1), /Invalid payment history page/);
    await db.exec(`UPDATE "Appointment" SET status = 'COMPLETED', "completedAt" = '2020-01-01',
      "razorpayOrderId" = 'order_test', "paymentPlatformFeePaise" = 323 WHERE id = 'paid'`);
    assert.equal((await service.getShopPaymentHistory('paid-shop', 0)).bookings[0].settlement.canSettle, true);
    await db.exec(`INSERT INTO "RouteTransfer" VALUES ('transfer', 'MANUAL_SETTLED', CURRENT_TIMESTAMP);
      INSERT INTO "RouteTransferItem" VALUES ('item', 'paid', 'BARBER', 5000, 'transfer')`);
    assert.deepEqual(
      (({ status, amountPaise, canSettle }) => ({ status, amountPaise, canSettle }))((await service.getShopPaymentHistory('paid-shop', 0)).bookings[0].settlement),
      { status: 'MANUAL_SETTLED', amountPaise: 5000, canSettle: false },
    );
    barberHistory = await barberService.getMyPaymentHistory('owner', 0);
    assert.equal(barberHistory.bookings[0].settlementStatus, 'SETTLED');
    await db.exec(`UPDATE "RouteTransfer" SET status = 'PROCESSED' WHERE id = 'transfer'`);
    assert.equal((await barberService.getMyPaymentHistory('owner', 0)).bookings[0].settlementStatus, 'ROUTE_PROCESSED');
    await db.exec(`UPDATE "RouteTransfer" SET status = 'MANUAL_REVIEW' WHERE id = 'transfer'`);
    assert.equal((await barberService.getMyPaymentHistory('owner', 0)).bookings[0].settlementStatus, 'REVIEW');
    await db.exec(`DELETE FROM "RouteTransferItem" WHERE id = 'item';
      UPDATE "Appointment" SET status = 'CANCELLED' WHERE id = 'paid';
      INSERT INTO "CancellationSettlement" VALUES ('cancel', 'paid', 'owner', 250, NULL)`);
    barberHistory = await barberService.getMyPaymentHistory('owner', 0);
    assert.equal(barberHistory.bookings[0].amountPaise, 250);
    assert.equal(barberHistory.bookings[0].settlementStatus, 'UNSETTLED');
    await db.exec(`UPDATE "CancellationSettlement" SET "barberRecordedAt" = CURRENT_TIMESTAMP WHERE id = 'cancel'`);
    assert.equal((await barberService.getMyPaymentHistory('owner', 0)).bookings[0].settlementStatus, 'SETTLED');
    await db.exec(`UPDATE "CancellationSettlement" SET "barberPaise" = 0 WHERE id = 'cancel'`);
    assert.equal((await barberService.getMyPaymentHistory('owner', 0)).bookings[0].settlementStatus, 'NOT_DUE');
    await db.exec(`INSERT INTO "Appointment" (id, "shopId", "customerName", "paymentStatus", "isWalkIn",
      "paymentAdvancePaise", "createdAt", date, "startTime", "endTime", status)
      SELECT 'page-' || n, 'paid-shop', 'Customer', 'PAID', false, 5000,
        '2026-12-21', '2026-12-25', '10:00', '10:30', 'COMPLETED'
      FROM generate_series(1, 52) AS n`);
    const firstPage = await barberService.getMyPaymentHistory('owner', 0);
    const secondPage = await barberService.getMyPaymentHistory('owner', 1);
    assert.equal(firstPage.bookings.length, 50);
    assert.equal(firstPage.hasMore, true);
    assert.equal(secondPage.bookings.length, 3);
    assert.equal(secondPage.hasMore, false);
    assert(!firstPage.bookings.some((row) => secondPage.bookings.some((other) => other.id === row.id)));
  } finally {
    if (prisma) await prisma.$disconnect();
    await server.stop().catch(() => {});
    await db.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
