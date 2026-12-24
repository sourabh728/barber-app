import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';

import { AppointmentStatus } from '../../generated/prisma/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  BUSINESS_TIMEZONE,
  formatDateKeyInTimeZone,
  slotInstantInBusinessTz,
} from '../verification/scoring';

const REMINDER_WINDOW_MS = 15 * 60_000;
const SWEEP_INTERVAL_MS = 30_000;
const CLAIM_LEASE_MS = 2 * 60_000;

@Injectable()
export class AppointmentReminderService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AppointmentReminderService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async remindAppointment(appointmentId: string) {
    try {
      const appointment = await this.prisma.appointment.findUnique({
        where: { id: appointmentId },
        select: {
          id: true,
          status: true,
          actualStartAt: true,
          date: true,
          startTime: true,
        },
      });
      if (
        !appointment ||
        appointment.status !== AppointmentStatus.CONFIRMED ||
        appointment.actualStartAt
      )
        return;
      const now = new Date();
      const startsAt = slotInstantInBusinessTz(
        appointment.date,
        appointment.startTime,
      );
      if (
        startsAt <= now ||
        startsAt.getTime() > now.getTime() + REMINDER_WINDOW_MS
      )
        return;
      await this.createReminders(appointment.id, startsAt, now);
      await this.deliverReminders(appointment.id, startsAt, now);
    } catch (error) {
      this.logger.error(
        `Appointment reminder failed for ${appointmentId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async sweep(now = new Date()) {
    if (this.running) return;
    this.running = true;
    const sweepStartedAt = Date.now();
    try {
      const end = new Date(now.getTime() + REMINDER_WINDOW_MS);
      const firstDate = formatDateKeyInTimeZone(now, BUSINESS_TIMEZONE);
      const lastDate = formatDateKeyInTimeZone(end, BUSINESS_TIMEZONE);
      const candidates = await this.prisma.appointment.findMany({
        where: {
          status: AppointmentStatus.CONFIRMED,
          actualStartAt: null,
          date: {
            gte: new Date(`${firstDate}T00:00:00.000Z`),
            lte: new Date(`${lastDate}T00:00:00.000Z`),
          },
        },
        select: { id: true, date: true, startTime: true },
      });

      for (const candidate of candidates) {
        try {
          const startsAt = slotInstantInBusinessTz(
            candidate.date,
            candidate.startTime,
          );
          const current = new Date(
            now.getTime() + Math.max(0, Date.now() - sweepStartedAt),
          );
          if (startsAt <= current || startsAt > end) continue;
          await this.createReminders(candidate.id, startsAt, current);
          await this.deliverReminders(candidate.id, startsAt, current);
        } catch (error) {
          this.logger.error(
            `Appointment reminder failed for ${candidate.id}`,
            error instanceof Error ? error.stack : String(error),
          );
        }
      }
    } catch (error) {
      this.logger.error(
        'Appointment reminder sweep failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.running = false;
    }
  }

  private async createReminders(
    appointmentId: string,
    startsAt: Date,
    now: Date,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Appointment" WHERE id = ${appointmentId} FOR UPDATE
      `;
      if (!locked.length) return;

      const appointment = await tx.appointment.findUnique({
        where: { id: appointmentId },
        select: {
          status: true,
          actualStartAt: true,
          date: true,
          startTime: true,
          customerId: true,
          customerName: true,
          serviceName: true,
          shop: { select: { name: true, ownerId: true } },
        },
      });
      if (
        !appointment ||
        appointment.status !== AppointmentStatus.CONFIRMED ||
        appointment.actualStartAt ||
        slotInstantInBusinessTz(
          appointment.date,
          appointment.startTime,
        ).getTime() !== startsAt.getTime() ||
        startsAt.getTime() <= Math.max(now.getTime(), Date.now())
      )
        return;

      const recipients = [
        ...(appointment.customerId
          ? [
              {
                recipient: 'CUSTOMER',
                userId: appointment.customerId,
                body: `Your ${appointment.serviceName} appointment at ${appointment.shop.name} starts at ${appointment.startTime}.`,
                href: `/history/${appointmentId}`,
              },
            ]
          : []),
        {
          recipient: 'BARBER',
          userId: appointment.shop.ownerId,
          body: `${appointment.customerName}'s ${appointment.serviceName} appointment starts at ${appointment.startTime}.`,
          href: '/barber/appointments',
        },
      ];

      for (const recipient of recipients) {
        const existing = await tx.appointmentReminder.findUnique({
          where: {
            appointmentId_startsAt_recipient: {
              appointmentId,
              startsAt,
              recipient: recipient.recipient,
            },
          },
          select: { id: true },
        });
        if (existing) continue;
        const notification = await tx.notification.create({
          data: {
            userId: recipient.userId,
            title: 'Upcoming appointment',
            body: recipient.body,
            href: recipient.href,
            appointmentId,
          },
        });
        await tx.appointmentReminder.create({
          data: {
            appointmentId,
            startsAt,
            recipient: recipient.recipient,
            notificationId: notification.id,
          },
        });
      }
    });
  }

  private async deliverReminders(
    appointmentId: string,
    startsAt: Date,
    now: Date,
  ) {
    const reminders = await this.prisma.appointmentReminder.findMany({
      where: { appointmentId, startsAt, sentAt: null },
      include: { notification: true },
    });
    await Promise.all(
      reminders.map(async (reminder) => {
        const claimedAt = new Date();
        const claim = await this.prisma.appointmentReminder.updateMany({
          where: {
            id: reminder.id,
            sentAt: null,
            OR: [
              { claimedAt: null },
              {
                claimedAt: {
                  lt: new Date(claimedAt.getTime() - CLAIM_LEASE_MS),
                },
              },
            ],
          },
          data: { claimedAt },
        });
        if (!claim.count) return;

        try {
          const appointment = await this.prisma.appointment.findUnique({
            where: { id: appointmentId },
            select: {
              status: true,
              actualStartAt: true,
              date: true,
              startTime: true,
            },
          });
          const deliveryTime = new Date(Math.max(now.getTime(), Date.now()));
          if (
            !appointment ||
            appointment.status !== AppointmentStatus.CONFIRMED ||
            appointment.actualStartAt ||
            slotInstantInBusinessTz(
              appointment.date,
              appointment.startTime,
            ).getTime() !== startsAt.getTime() ||
            deliveryTime >= startsAt
          )
            return;

          const result = await this.notifications.sendPushToUser(
            reminder.notification.userId,
            {
              title: reminder.notification.title,
              body: reminder.notification.body,
              href: reminder.notification.href,
              appointmentId,
              channelId: 'booking-updates',
              data: { type: 'APPOINTMENT_REMINDER' },
              ttl: Math.max(
                1,
                Math.floor(
                  (startsAt.getTime() - deliveryTime.getTime()) / 1000,
                ),
              ),
            },
          );
          if (result.sent) {
            await this.prisma.appointmentReminder.updateMany({
              where: { id: reminder.id, claimedAt },
              data: { sentAt: new Date() },
            });
          }
        } finally {
          await this.prisma.appointmentReminder.updateMany({
            where: { id: reminder.id, claimedAt },
            data: { claimedAt: null },
          });
        }
      }),
    );
  }
}
