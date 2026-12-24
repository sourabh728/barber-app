const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { PrismaService } = require('../src/prisma/prisma.service');
const { PayoutMethodsService } = require('../src/payout-methods/payout-methods.service');
const { PayoutMethodsController } = require('../src/payout-methods/payout-methods.controller');
const { AdminService } = require('../src/admin/admin.service');
const { NotificationsService } = require('../src/notifications/notifications.service');
const { JwtAuthGuard } = require('../src/auth/guards/jwt-auth.guard');
const { RolesGuard } = require('../src/auth/guards/roles.guard');
const { ValidationPipe } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { ConfigService } = require('@nestjs/config');

async function main() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 10 });
  let prisma;
  try {
    await db.exec(`
      CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'BARBER', 'ADMIN');
      CREATE TABLE "User" (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, role "UserRole" NOT NULL, phone TEXT);
      CREATE TABLE "Shop" (id TEXT PRIMARY KEY, name TEXT NOT NULL, "ownerId" TEXT NOT NULL, phone TEXT, email TEXT, "qrToken" TEXT UNIQUE NOT NULL, "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE "ShopQrCode" (id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT UNIQUE NOT NULL, "shopId" TEXT, "claimedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP);
      CREATE UNIQUE INDEX "ShopQrCode_shopId_key" ON "ShopQrCode" ("shopId");
      CREATE TABLE "Notification" (
        id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
        href TEXT, "appointmentId" TEXT, "readAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO "User" (id, name, email, role) VALUES
        ('owner-1','Barber One','one@example.test','BARBER'),
        ('owner-2','Barber Two','two@example.test','BARBER'),
        ('owner-3','Barber Three','three@example.test','BARBER'),
        ('admin-1','Admin','admin@example.test','ADMIN');
      INSERT INTO "Shop" (id, name, "ownerId", phone, email, "qrToken") VALUES
        ('shop-1','Shop One','owner-1','9999999999','shop@example.test','old-qr'),
        ('shop-2','Shop Two','owner-2',null,null,'second-qr');
    `);
    await db.exec(readFileSync(join(
      process.cwd(), 'prisma', 'migrations',
      '20261214010000_barber_payout_method_review', 'migration.sql',
    ), 'utf8'));
    await db.exec(readFileSync(join(
      process.cwd(), 'prisma', 'migrations',
      '20261214100000_route_account_onboarding', 'migration.sql',
    ), 'utf8'));
    await db.exec(readFileSync(join(
      process.cwd(), 'prisma', 'migrations',
      '20261217080000_multiple_shop_qr_codes', 'migration.sql',
    ), 'utf8'));
    await db.exec(`INSERT INTO "RouteAccount" (id, "ownerId", "encryptedDetails", "idempotencyKey", "updatedAt")
      VALUES ('route-3','owner-3','encrypted','key-3',CURRENT_TIMESTAMP)`);
    await server.start();
    process.env.DATABASE_URL = `postgresql://test:test@${server.getServerConn()}/test`;
    prisma = new PrismaService();
    const pushes = [];
    const notifications = { sendPushToUser: async (id, payload) => { pushes.push({ id, payload }); } };
    const service = new PayoutMethodsService(prisma, notifications);

    await service.remindMissing();
    await service.remindMissing();
    const reminders = await db.query(`SELECT "userId", href FROM "Notification" WHERE title = 'Complete your payment method'`);
    assert.deepEqual(reminders.rows.map((row) => row.userId).sort(), ['owner-1', 'owner-2']);
    assert.ok(reminders.rows.every((row) => row.href === '/profile'));

    const first = await service.submit('owner-1', { accountName: 'Barber One', upiId: 'barber@upi' });
    assert.equal(first.status, 'IN_REVIEW');
    assert.equal(first.revision, 1);
    const reviews = await service.listReviews();
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].ownerId, 'owner-1');
    assert.deepEqual(reviews[0].owner.shops[0], { id: 'shop-1', name: 'Shop One', phone: '9999999999', email: 'shop@example.test' });
    const id = reviews[0].id;
    const second = await service.submit('owner-1', { accountName: 'Barber One', upiId: 'newbarber@upi' });
    assert.equal(second.revision, 2);
    await assert.rejects(() => service.review('admin-1', id, { decision: 'APPROVED', revision: 1 }), /changed or was already reviewed/);
    assert.equal((await service.getMine('owner-1')).status, 'IN_REVIEW');
    await service.review('admin-1', id, { decision: 'APPROVED', revision: 2 });
    assert.equal((await service.getMine('owner-1')).status, 'APPROVED');
    const admin = new AdminService(prisma, new ConfigService());
    await assert.rejects(() => admin.createShopQrCode('Shop Two', 'shop-2'), /Approve/);
    const firstQr = await admin.createShopQrCode('Shop One', 'shop-1');
    const nextQr = await admin.createShopQrCode('Replacement', 'shop-1');
    assert.equal(firstQr.claimed, true);
    assert.equal(nextQr.shopId, 'shop-1');
    const codes = await admin.listShopQrCodes();
    assert.equal(codes.filter((code) => code.shopId === 'shop-1').length, 3);
    for (const token of ['old-qr', JSON.parse(firstQr.qrPayload).token, JSON.parse(nextQr.qrPayload).token]) {
      const shop = await prisma.shop.findFirst({
        where: { OR: [{ qrToken: token }, { qrCodes: { some: { token } } }] },
        select: { id: true },
      });
      assert.equal(shop.id, 'shop-1');
    }
    const unclaimed = await admin.createShopQrCode('Printed shop1');
    await assert.rejects(() => admin.assignShopQrCode(unclaimed.id, 'shop-2'), /Approve/);
    await assert.rejects(() => admin.assignShopQrCode(unclaimed.id, 'missing-shop'), /Shop not found/);
    const assigned = await admin.assignShopQrCode(unclaimed.id, 'shop-1');
    assert.equal(assigned.shopName, 'Shop One');
    assert.equal(assigned.qrPayload, unclaimed.qrPayload);
    assert.equal(assigned.claimed, true);
    await assert.rejects(() => admin.assignShopQrCode(unclaimed.id, 'shop-1'), /already linked/);
    await assert.rejects(() => admin.deleteShopQrCode(unclaimed.id), /already linked/);
    for (const token of ['old-qr', JSON.parse(firstQr.qrPayload).token, JSON.parse(nextQr.qrPayload).token, JSON.parse(unclaimed.qrPayload).token]) {
      const shop = await prisma.shop.findFirst({
        where: { OR: [{ qrToken: token }, { qrCodes: { some: { token } } }] },
        select: { id: true },
      });
      assert.equal(shop.id, 'shop-1');
    }
    await db.query(`INSERT INTO "Shop" (id, name, "ownerId", "qrToken") VALUES ('shop-3', 'Third Shop', 'owner-1', 'third-qr')`);
    const concurrentQr = await admin.createShopQrCode('Concurrent');
    const outcomes = await Promise.allSettled([
      admin.assignShopQrCode(concurrentQr.id, 'shop-1'),
      admin.assignShopQrCode(concurrentQr.id, 'shop-3'),
    ]);
    assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1);
    const claimedQr = await prisma.shopQrCode.findUniqueOrThrow({ where: { id: concurrentQr.id } });
    const winningShop = await prisma.shop.findUniqueOrThrow({ where: { id: claimedQr.shopId }, select: { qrToken: true } });
    assert.equal(winningShop.qrToken, claimedQr.token);
    const deleteRaceQr = await admin.createShopQrCode('Assignment or deletion');
    const deleteRace = await Promise.allSettled([
      admin.assignShopQrCode(deleteRaceQr.id, 'shop-1'),
      admin.deleteShopQrCode(deleteRaceQr.id),
    ]);
    assert.equal(deleteRace.filter((result) => result.status === 'fulfilled').length, 1);
    const remaining = await prisma.shopQrCode.findUnique({ where: { id: deleteRaceQr.id } });
    const currentShop = await prisma.shop.findUniqueOrThrow({ where: { id: 'shop-1' }, select: { qrToken: true } });
    if (remaining) {
      assert.equal(remaining.shopId, 'shop-1');
      assert.equal(currentShop.qrToken, remaining.token);
    } else {
      assert.notEqual(currentShop.qrToken, JSON.parse(deleteRaceQr.qrPayload).token);
    }
    await assert.rejects(() => service.review('admin-1', id, { decision: 'APPROVED', revision: 2 }), /changed or was already reviewed/);

    const changed = await service.submit('owner-1', { accountName: 'Barber One', upiId: 'updated@upi' });
    assert.equal(changed.status, 'IN_REVIEW');
    assert.equal(changed.revision, 3);
    await assert.rejects(() => service.review('admin-1', id, { decision: 'REJECTED', revision: 3 }), /reason/);
    await service.review('admin-1', id, { decision: 'REJECTED', revision: 3, reason: 'Name does not match' });
    const rejected = await service.getMine('owner-1');
    assert.equal(rejected.status, 'REJECTED');
    assert.equal(rejected.rejectionReason, 'Name does not match');

    const messages = await db.query(`SELECT "userId", title, body FROM "Notification"`);
    assert.equal(messages.rows.length, 12);
    assert.equal(messages.rows.filter((row) => row.userId === 'admin-1').length, 5);
    assert(messages.rows.some((row) => row.userId === 'owner-1' && row.title === 'Payment method rejected'));
    assert(messages.rows.every((row) => !row.body.includes('@')));
    assert(pushes.some((push) => push.id === 'admin-1'));

    await db.exec(`
      CREATE FUNCTION fail_admin_notice() RETURNS TRIGGER AS $$
      BEGIN
        IF NEW."userId" = 'admin-1' THEN RAISE EXCEPTION 'notification failure'; END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_admin_notice BEFORE INSERT ON "Notification"
      FOR EACH ROW EXECUTE FUNCTION fail_admin_notice();
    `);
    await assert.rejects(() => service.submit('owner-1', { accountName: 'Barber One', upiId: 'again@upi' }));
    const afterFailure = await service.getMine('owner-1');
    assert.equal(afterFailure.status, 'REJECTED');
    assert.equal(afterFailure.revision, 3);
    assert.equal(afterFailure.upiId, 'updated@upi');
    const afterMessages = await db.query(`SELECT COUNT(*) AS count FROM "Notification"`);
    assert.equal(Number(afterMessages.rows[0].count), 12);

    await db.exec(`DROP TRIGGER fail_admin_notice ON "Notification"; DROP FUNCTION fail_admin_notice()`);
    const moduleRef = await Test.createTestingModule({
      controllers: [PayoutMethodsController],
      providers: [
        PayoutMethodsService,
        RolesGuard,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).overrideGuard(JwtAuthGuard).useValue({
      canActivate(context) {
        const request = context.switchToHttp().getRequest();
        request.user = { userId: request.headers['x-test-user'], role: request.headers['x-test-role'] };
        return true;
      },
    }).compile();
    const app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    try {
      await app.listen(0, '127.0.0.1');
      const base = await app.getUrl();
      const request = (path, role, user, method = 'GET', body) => fetch(`${base}${path}`, {
        method,
        headers: { 'x-test-role': role, 'x-test-user': user, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.equal((await request('/payout-methods/reviews', 'BARBER', 'owner-1')).status, 403);
      assert.equal((await request('/payout-methods/me', 'CUSTOMER', 'owner-1')).status, 403);
      assert.equal((await request('/payout-methods/me', 'ADMIN', 'admin-1', 'PUT', { accountName: 'Admin', upiId: 'admin@upi' })).status, 403);
      assert.equal((await request('/payout-methods/me', 'BARBER', 'owner-1', 'PUT', { accountName: 'Barber One', upiId: 'invalid' })).status, 400);
      const submitted = await request('/payout-methods/me', 'BARBER', 'owner-1', 'PUT', { accountName: 'Barber One', upiId: 'final@upi' });
      assert.equal(submitted.status, 200);
      assert.equal((await submitted.json()).revision, 4);
      assert.equal((await request(`/payout-methods/reviews/${id}`, 'ADMIN', 'admin-1', 'PATCH', { decision: 'APPROVED', revision: 3 })).status, 409);
      assert.equal((await request(`/payout-methods/reviews/${id}`, 'ADMIN', 'admin-1', 'PATCH', { decision: 'APPROVED', revision: 4 })).status, 200);
    } finally {
      await app.close();
    }
  } finally {
    if (prisma) await prisma.$disconnect();
    await server.stop();
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
