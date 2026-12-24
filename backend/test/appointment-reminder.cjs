const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { PrismaService } = require('../src/prisma/prisma.service');
const {
  AppointmentReminderService,
} = require('../src/shops/appointment-reminder.service');
const {
  formatDateKeyInTimeZone,
  BUSINESS_TIMEZONE,
} = require('../src/verification/scoring');

function slotParts(instant) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: BUSINESS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  return {
    date: formatDateKeyInTimeZone(instant, BUSINESS_TIMEZONE),
    time: `${parts.find((part) => part.type === 'hour').value}:${parts.find((part) => part.type === 'minute').value}`,
  };
}

async function main() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({
    db,
    port: 0,
    host: '127.0.0.1',
    maxConnections: 10,
  });
  let prisma;
  try {
    await db.exec(`
      CREATE TYPE "AppointmentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'REJECTED');
      CREATE TABLE "User" (id TEXT PRIMARY KEY);
      CREATE TABLE "Shop" (id TEXT PRIMARY KEY, name TEXT NOT NULL, "ownerId" TEXT NOT NULL REFERENCES "User"(id));
      CREATE TABLE "Appointment" (
        id TEXT PRIMARY KEY, "shopId" TEXT NOT NULL REFERENCES "Shop"(id),
        "customerId" TEXT REFERENCES "User"(id), "customerName" TEXT NOT NULL,
        "serviceName" TEXT NOT NULL, status "AppointmentStatus" NOT NULL,
        date DATE NOT NULL, "startTime" TEXT NOT NULL, "actualStartAt" TIMESTAMP
      );
      CREATE TABLE "Notification" (
        id TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"(id),
        title TEXT NOT NULL, body TEXT NOT NULL, href TEXT, "appointmentId" TEXT,
        "readAt" TIMESTAMP, "createdAt" TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO "User" VALUES ('customer'), ('owner');
      INSERT INTO "Shop" VALUES ('shop', 'Example shop', 'owner');
    `);
    await db.exec(
      readFileSync(
        join(
          process.cwd(),
          'prisma',
          'migrations',
          '20261226100000_appointment_reminders',
          'migration.sql',
        ),
        'utf8',
      ),
    );
    await server.start();
    process.env.DATABASE_URL = `postgresql://test:test@${server.getServerConn()}/test`;
    prisma = new PrismaService();

    const startsAt = new Date(
      Math.floor(Date.now() / 60_000) * 60_000 + 10 * 60_000,
    );
    const slot = slotParts(startsAt);
    await db.query(
      'INSERT INTO "Appointment" VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL)',
      [
        'booking',
        'shop',
        'customer',
        'Customer',
        'Haircut',
        'CONFIRMED',
        slot.date,
        slot.time,
      ],
    );

    const pushes = [];
    let customerFails = true;
    const notifications = {
      async sendPushToUser(userId, payload) {
        pushes.push({ userId, payload });
        if (userId === 'customer' && customerFails)
          return { sent: false, reason: 'network' };
        return { sent: true };
      },
    };
    const first = new AppointmentReminderService(prisma, notifications);
    const second = new AppointmentReminderService(prisma, notifications);
    await first.sweep(new Date(startsAt.getTime() - 16 * 60_000));
    assert.equal(await prisma.notification.count(), 0);

    await first.sweep(new Date(startsAt.getTime() - 15 * 60_000));
    await second.sweep(new Date(startsAt.getTime() - 15 * 60_000));
    assert.equal(await prisma.notification.count(), 2);
    assert.equal(await prisma.appointmentReminder.count(), 2);
    assert.equal(pushes.filter((push) => push.userId === 'owner').length, 1);
    assert.ok(pushes.some((push) => push.userId === 'customer'));
    assert.ok(
      pushes.every((push) => push.payload.data.type === 'APPOINTMENT_REMINDER'),
    );
    assert.ok(
      pushes.every((push) => push.payload.channelId === 'booking-updates'),
    );

    customerFails = false;
    await first.sweep(new Date());
    assert.equal(await prisma.notification.count(), 2);
    assert.equal(
      await prisma.appointmentReminder.count({
        where: { sentAt: { not: null } },
      }),
      2,
    );
    assert.equal(pushes.filter((push) => push.userId === 'owner').length, 1);

    const rescheduledAt = new Date(startsAt.getTime() + 60_000);
    const newSlot = slotParts(rescheduledAt);
    await db.query(
      'UPDATE "Appointment" SET date = $1, "startTime" = $2 WHERE id = $3',
      [newSlot.date, newSlot.time, 'booking'],
    );
    await first.sweep(new Date());
    assert.equal(await prisma.notification.count(), 4);
    assert.equal(await prisma.appointmentReminder.count(), 4);

    await db.exec(
      `UPDATE "Appointment" SET status = 'CANCELLED' WHERE id = 'booking'`,
    );
    await first.sweep(new Date());
    assert.equal(await prisma.notification.count(), 4);

    await db.query(
      'INSERT INTO "Appointment" VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL)',
      [
        'late',
        'shop',
        'customer',
        'Customer',
        'Haircut',
        'PENDING',
        slot.date,
        slot.time,
      ],
    );
    await first.sweep(new Date());
    assert.equal(await prisma.notification.count(), 4);
    customerFails = true;
    await db.exec(
      `UPDATE "Appointment" SET status = 'CONFIRMED' WHERE id = 'late'`,
    );
    await first.remindAppointment('late');
    assert.equal(await prisma.notification.count(), 6);
    const lateCustomerPushes = () =>
      pushes.filter(
        (push) =>
          push.userId === 'customer' && push.payload.appointmentId === 'late',
      ).length;
    assert.equal(lateCustomerPushes(), 1);
    await db.exec(
      `UPDATE "Appointment" SET status = 'CANCELLED' WHERE id = 'late'`,
    );
    customerFails = false;
    await first.sweep(new Date());
    assert.equal(lateCustomerPushes(), 1);

    await db.exec(`DELETE FROM "Notification" WHERE "userId" = 'customer'`);
    assert.equal(await prisma.appointmentReminder.count(), 3);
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
