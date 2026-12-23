const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHmac } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { ConfigService } = require('@nestjs/config');
const { PrismaService } = require('../src/prisma/prisma.service');
const { RouteAccountsService } = require('../src/payout-methods/route-accounts.service');
const { RouteTransfersService } = require('../src/payout-methods/route-transfers.service');
const { PaymentsService } = require('../src/payments/payments.service');

async function main() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1', maxConnections: 10 });
  let prisma;
  const originalFetch = global.fetch;
  try {
    await db.exec(`
      CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'BARBER', 'ADMIN');
      CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING','CONFIRMED','IN_PROGRESS','COMPLETED','CANCELLED','REJECTED');
      CREATE TYPE "AppointmentPaymentStatus" AS ENUM ('NOT_REQUIRED','PENDING','PAID');
      CREATE TABLE "User" (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, role "UserRole" NOT NULL);
      CREATE TABLE "Shop" (id TEXT PRIMARY KEY, name TEXT NOT NULL, "ownerId" TEXT NOT NULL);
      CREATE TABLE "Notification" (
        id TEXT PRIMARY KEY, "userId" TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
        href TEXT, "appointmentId" TEXT, "readAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE "Appointment" (
        id TEXT PRIMARY KEY, "shopId" TEXT NOT NULL, status "AppointmentStatus" NOT NULL,
        "paymentStatus" "AppointmentPaymentStatus" NOT NULL, "completedAt" TIMESTAMPTZ(3), "isWalkIn" BOOLEAN NOT NULL DEFAULT false,
        "payoutManualReview" BOOLEAN NOT NULL DEFAULT false, "razorpayOrderId" TEXT,
        "razorpayPaymentId" TEXT, "paymentAmountPaise" INTEGER, "paymentAdvancePaise" INTEGER,
        "paymentPlatformFeePaise" INTEGER, "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO "User" VALUES ('barber','Shop Owner','owner@example.test','BARBER'),
        ('admin','Administrator','admin@example.test','ADMIN');
      INSERT INTO "Shop" VALUES ('shop','Example Shop','barber');
    `);
    await db.exec(readFileSync(join(process.cwd(), 'prisma', 'migrations',
      '20261214100000_route_account_onboarding', 'migration.sql'), 'utf8'));
    await db.exec(readFileSync(join(process.cwd(), 'prisma', 'migrations',
      '20261214120000_manual_settlement_reference', 'migration.sql'), 'utf8'));
    await server.start();
    process.env.DATABASE_URL = `postgresql://test:test@${server.getServerConn()}/test`;
    prisma = new PrismaService();
    const config = new ConfigService({
      ROUTE_ONBOARDING_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      ROUTE_TRANSFERS_ENABLED: 'true',
      ROUTE_PAYOUTS_START_AT: '2020-01-01T00:00:00Z',
      RAZORPAY_KEY_ID: 'rzp_live_fake',
      RAZORPAY_KEY_SECRET: 'fake-secret',
      RAZORPAY_WEBHOOK_SECRET: 'fake-webhook-secret',
    });
    const accounts = new RouteAccountsService(prisma, config);
    const transfers = new RouteTransfersService(prisma, config);
    config.set('ROUTE_TRANSFERS_ENABLED', 'false');
    await assert.rejects(() => transfers.run(true, 'admin'), /Route transfers are disabled/);
    config.set('ROUTE_TRANSFERS_ENABLED', 'true');
    const details = {
      legalBusinessName: 'Example Shop',
      businessType: 'individual',
      email: 'owner@example.test',
      phone: '9876543210',
      beneficiaryName: 'Example Owner',
      upiId: 'owner@upi',
      tncAccepted: true,
    };
    const accountRequests = [];
    const transferRequests = [];
    const payments = new Map();
    let accountNumber = 0;
    let failNextTransfer = false;
    let failNextCreation = false;
    let wrongVpa = false;
    global.fetch = async (url, options = {}) => {
      if (url === 'https://api.razorpay.com/v2/accounts') {
        accountRequests.push({ body: JSON.parse(options.body), key: options.headers['Idempotency-Key'] });
        if (failNextCreation) {
          failNextCreation = false;
          throw new Error('Connection lost after request');
        }
        accountNumber++;
        return Response.json({
          id: `acc_test${accountNumber}`, product_config: {
            id: `acc_prd_test${accountNumber}`,
            activation_status: 'activated',
            active_configuration: { settlement_accounts: [{ method: 'upi', upi: { vpa: accountRequests.at(-1).body.settlement_accounts[0].upi.vpa }, verification_status: 'verified', active: true }] },
          },
        });
      }
      if (url === 'https://api.razorpay.com/v2/accounts/acc_test1/products/acc_prd_test1') {
        return Response.json({
          id: 'acc_prd_test1', account_id: 'acc_test1', activation_status: 'activated',
          active_configuration: { settlement_accounts: [{ method: 'upi', upi: { vpa: wrongVpa ? 'different@upi' : 'owner@upi' }, verification_status: 'verified', active: true }] },
        });
      }
      if (url.startsWith('https://api.razorpay.com/v1/payments/')) {
        const payment = payments.get(url.split('/').pop());
        return Response.json(payment || {}, { status: payment ? 200 : 404 });
      }
      if (url === 'https://api.razorpay.com/v1/transfers') {
        const request = JSON.parse(options.body);
        transferRequests.push(request);
        if (failNextTransfer) {
          failNextTransfer = false;
          throw new Error('Connection lost after request');
        }
        return Response.json({
          id: `trf_test${transferRequests.length}`,
          status: 'processed',
          recipient: request.account,
          amount: request.amount,
          currency: request.currency,
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    const barber = await accounts.submit('barber', details);
    const encrypted = await prisma.routeAccount.findUniqueOrThrow({ where: { ownerId: 'barber' } });
    assert(!encrypted.encryptedDetails.includes(details.upiId));
    assert.deepEqual((await accounts.mine('barber')).details, details);
    await accounts.create(barber.id, barber.revision);
    assert.equal(accountRequests[0].body.settlement_accounts[0].upi.vpa, details.upiId);
    assert.equal(accountRequests[0].body.tnc_accepted, true);
    await accounts.confirmName(barber.id, barber.revision, 'admin');
    assert.equal((await accounts.mine('barber')).state, 'ACTIVE');
    await assert.rejects(() => accounts.submit('barber', details), /already being created or linked/);

    const admin = await accounts.submit('admin', { ...details, legalBusinessName: 'Admin Example', upiId: 'admin@upi' });
    failNextCreation = true;
    await assert.rejects(() => accounts.create(admin.id, admin.revision), /Retry this same submission safely/);
    await accounts.create(admin.id, admin.revision);
    assert.equal(accountRequests[1].key, accountRequests[2].key);
    assert.deepEqual(accountRequests[1].body, accountRequests[2].body);
    await accounts.confirmName(admin.id, admin.revision, 'admin');

    const paymentService = new PaymentsService(prisma, config, {});
    const event = { event: 'account.updated', payload: { account: { entity: { id: 'acc_test1' } } } };
    const raw = Buffer.from(JSON.stringify(event));
    const signature = createHmac('sha256', 'fake-webhook-secret').update(raw).digest('hex');
    await assert.rejects(() => paymentService.handleCapturedWebhook(raw, '0'.repeat(64), event), /Invalid webhook signature/);
    await paymentService.handleCapturedWebhook(raw, signature, event);
    assert.equal((await accounts.mine('barber')).state, 'NAME_MATCH_REQUIRED');
    await assert.rejects(() => accounts.confirmName(barber.id, barber.revision, 'admin'), /not confirmed/);
    wrongVpa = true;
    await accounts.refresh(barber.id, barber.revision);
    await assert.rejects(() => accounts.confirmName(barber.id, barber.revision, 'admin'), /not confirmed/);
    wrongVpa = false;
    await accounts.refresh(barber.id, barber.revision);
    await accounts.confirmName(barber.id, barber.revision, 'admin');

    async function addBooking(number, advance = 10000, fee = 400) {
      const id = `booking${number}`;
      const paymentId = `pay_${number}`;
      const orderId = `order_${number}`;
      const amount = advance + fee + 100;
      payments.set(paymentId, { id: paymentId, order_id: orderId, amount, amount_refunded: 0, currency: 'INR', status: 'captured' });
      await db.query(`INSERT INTO "Appointment" (id, "shopId", status, "paymentStatus", "completedAt",
        "razorpayOrderId", "razorpayPaymentId", "paymentAmountPaise", "paymentAdvancePaise", "paymentPlatformFeePaise")
        VALUES ($1,'shop','COMPLETED','PAID',CURRENT_TIMESTAMP - INTERVAL '2 days',$2,$3,$4,$5,$6)`,
        [id, orderId, paymentId, amount, advance, fee]);
    }

    for (let i = 1; i <= 4; i++) await addBooking(i);
    const first = await transfers.run(false);
    assert.equal(first.belowMinimum, 1);
    assert.deepEqual(transferRequests.map((item) => item.amount), [1600]);
    await addBooking(5);
    await transfers.run(false);
    assert.deepEqual(transferRequests.map((item) => item.amount), [1600, 50000, 400]);
    await transfers.run(false);
    assert.equal(transferRequests.length, 3);

    await addBooking(6);
    await addBooking(7);
    await transfers.run(true, 'admin');
    assert.deepEqual(transferRequests.map((item) => item.amount), [1600, 50000, 400, 20000, 800]);

    await addBooking(8);
    failNextTransfer = true;
    const uncertain = await transfers.run(true, 'admin');
    assert.equal(uncertain.held, 1);
    const requestCount = transferRequests.length;
    await transfers.run(true, 'admin');
    assert.equal(transferRequests.length, requestCount);
    const held = await prisma.routeTransfer.findMany({ where: { status: 'MANUAL_REVIEW' } });
    assert.equal(held.length, 1);
    assert.match(held[0].failure, /may have been created/);
    await assert.rejects(() => transfers.retryUnavailable(held[0].id, 'admin'), /Only transfers held/);
    const failedEvent = {
      event: 'transfer.failed',
      payload: { transfer: { entity: {
        id: 'trf_unknown1', recipient: held[0].recipientAccountId,
        amount: held[0].amountPaise, currency: 'INR',
        notes: { payout_batch_id: held[0].id },
      } } },
    };
    const failedRaw = Buffer.from(JSON.stringify(failedEvent));
    const failedSignature = createHmac('sha256', 'fake-webhook-secret').update(failedRaw).digest('hex');
    await paymentService.handleCapturedWebhook(failedRaw, failedSignature, failedEvent);
    const reconciled = await prisma.routeTransfer.findUniqueOrThrow({ where: { id: held[0].id } });
    assert.equal(reconciled.razorpayTransferId, 'trf_unknown1');
    assert.equal(reconciled.status, 'MANUAL_REVIEW');

    await addBooking(9);
    await prisma.routeAccount.update({ where: { ownerId: 'barber' }, data: { state: 'NAME_MATCH_REQUIRED' } });
    const missing = await transfers.run(true, 'admin');
    assert.equal(missing.held, 1);
    const unavailable = await prisma.routeTransfer.findFirstOrThrow({ where: { status: 'HELD_UNAVAILABLE', kind: 'BARBER' } });
    await assert.rejects(() => transfers.retryUnavailable(unavailable.id, 'admin'), /active linked account/);
    await prisma.routeAccount.update({ where: { ownerId: 'barber' }, data: { state: 'ACTIVE' } });
    const retried = await transfers.retryUnavailable(unavailable.id, 'admin');
    assert.equal(retried.status, 'PROCESSED');
    assert.equal(retried.amountPaise, 10000);

    await addBooking(10, 10000, 50);
    const smallFee = await transfers.run(true, 'admin');
    assert.equal(smallFee.held, 1);
    const smallItem = await prisma.routeTransferItem.findUniqueOrThrow({
      where: { appointmentId_kind: { appointmentId: 'booking10', kind: 'ADMIN' } },
      include: { transfer: true },
    });
    assert.equal(smallItem.transfer.status, 'MANUAL_REVIEW');
    assert.match(smallItem.transfer.failure, /below ₹1/);

    await addBooking(11);
    payments.get('pay_11').amount_refunded = 100;
    const beforeRefund = transferRequests.length;
    const refunded = await transfers.run(true, 'admin');
    assert.equal(refunded.held, 2);
    assert.equal(transferRequests.length, beforeRefund);
    await transfers.run(true, 'admin');
    assert.equal(transferRequests.length, beforeRefund);

    await addBooking(12);
    await transfers.scheduledRun();
    const afterScheduledRun = transferRequests.length;
    await addBooking(13, 40000, 400);
    await transfers.scheduledRun();
    assert.equal(transferRequests.length, afterScheduledRun);
    await transfers.run(true, 'admin');
    assert.equal(transferRequests.length, afterScheduledRun + 2);

    await addBooking(14);
    await addBooking(15);
    const otherWorker = new RouteTransfersService(prisma, config);
    await Promise.allSettled([transfers.run(true, 'admin'), otherWorker.run(true, 'admin')]);
    await transfers.run(true, 'admin');
    const concurrentItems = await prisma.routeTransferItem.findMany({
      where: { appointmentId: { in: ['booking14', 'booking15'] } },
      include: { transfer: true },
    });
    assert.equal(concurrentItems.length, 4);
    for (const item of concurrentItems) {
      assert.equal(item.transfer.status, 'PROCESSED');
      assert.equal(transferRequests.filter((request) => request.notes.payout_batch_id === item.transferId).length, 1);
    }
    await addBooking(16);
    await db.query('UPDATE "Appointment" SET "paymentAdvancePaise" = NULL WHERE id = $1', ['booking16']);
    const invalidSnapshot = await transfers.run(true, 'admin');
    assert.equal(invalidSnapshot.held, 1);
    const invalid = await db.query('SELECT "payoutManualReview" FROM "Appointment" WHERE id = $1', ['booking16']);
    assert.equal(invalid.rows[0].payoutManualReview, true);

    await addBooking(17);
    await addBooking(18);
    await addBooking(19);
    await db.query(`INSERT INTO "Shop" (id, name, "ownerId") VALUES ('shop-2', 'Second Shop', 'barber')`);
    await db.query(`UPDATE "Appointment" SET "shopId" = 'shop-2' WHERE id = 'booking18'`);
    await db.query(`UPDATE "Appointment" SET "completedAt" = '2018-01-01' WHERE id = 'booking17'`);
    await db.query(`UPDATE "Appointment" SET "completedAt" = CURRENT_TIMESTAMP + INTERVAL '1 day' WHERE id = 'booking19'`);
    const list = await transfers.manualSettlements();
    assert.equal(list.manualEnabled, false);
    assert.equal(list.reviewCount, 2);
    assert.deepEqual(new Set(list.reviewBookings.map((item) => item.id)), new Set(['booking16', 'booking19']));
    const pending = list.groups.find((group) => group.ownerId === 'barber');
    assert.deepEqual(pending.bookings.map((item) => item.id), ['booking17', 'booking18']);
    assert.equal(pending.pendingPaise, 20000);
    assert.deepEqual(new Set(pending.shopNames), new Set(['Example Shop', 'Second Shop']));
    const settlement = { ownerId: 'barber', bookingIds: ['booking17'], paymentIds: ['pay_17'], amountPaise: 10000, reference: 'upi-ref-17' };
    await assert.rejects(() => transfers.recordManualSettlement(settlement, 'admin'), /Disable Route transfers/);
    config.set('ROUTE_TRANSFERS_ENABLED', 'false');
    await addBooking(20);
    await db.query('UPDATE "Appointment" SET "isWalkIn" = true WHERE id = $1', ['booking20']);
    await assert.rejects(() => transfers.recordManualSettlement({ ...settlement, bookingIds: ['booking20'], paymentIds: ['pay_20'] }, 'admin'), /booking changed/);
    await db.query('UPDATE "Appointment" SET status = $1 WHERE id = $2', ['CANCELLED', 'booking20']);
    await assert.rejects(() => transfers.recordManualSettlement({ ...settlement, amountPaise: 9999 }, 'admin'), /amount changed/);
    await assert.rejects(() => transfers.recordManualSettlement({ ...settlement, paymentIds: ['pay_wrong'] }, 'admin'), /booking changed/);
    settlement.reference = 'Manually paid; no reference provided';
    const beforeManual = transferRequests.length;
    await transfers.recordManualSettlement(settlement, 'admin');
    await assert.rejects(() => transfers.recordManualSettlement(settlement, 'admin'), /already settled or reserved/);
    assert.equal(transferRequests.length, beforeManual);
    const history = await transfers.manualSettlements();
    assert.equal(history.history[0].manualReference, 'Manually paid; no reference provided');
    assert.equal(history.history[0].requestedById, 'admin');
    assert.equal(history.groups[0].pendingPaise, 10000);
    const concurrent = await Promise.allSettled([
      transfers.recordManualSettlement({ ...settlement, bookingIds: ['booking18'], paymentIds: ['pay_18'] }, 'admin'),
      otherWorker.recordManualSettlement({ ...settlement, bookingIds: ['booking18'], paymentIds: ['pay_18'] }, 'admin'),
    ]);
    assert.equal(concurrent.filter((result) => result.status === 'fulfilled').length, 1);
    config.set('ROUTE_TRANSFERS_ENABLED', 'true');
    await transfers.run(true, 'admin');
    const manualItems = await prisma.routeTransferItem.findMany({
      where: { appointmentId: { in: ['booking17', 'booking18'] }, kind: 'BARBER' },
      include: { transfer: true },
    });
    assert.equal(manualItems.length, 2);
    assert(manualItems.every((item) => item.transfer.status === 'MANUAL_SETTLED'));
    assert(accountRequests.every((request) => request.key));
  } finally {
    global.fetch = originalFetch;
    if (prisma) await prisma.$disconnect();
    await server.stop();
    await db.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
