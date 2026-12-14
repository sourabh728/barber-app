import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

export const APPROVAL_EXPIRED_REASON =
  'Barber did not respond within 60 seconds';

@Injectable()
export class ApprovalExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ApprovalExpiryService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    void this.sweep();
    this.timer = setInterval(() => void this.sweep(), 1000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep() {
    if (this.running) return;
    this.running = true;
    try {
      const expired = await this.prisma.$queryRaw<{ id: string }[]>`
        UPDATE "Appointment"
        SET "status" = 'CANCELLED', "cancelReason" = ${APPROVAL_EXPIRED_REASON},
            "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
        WHERE id IN (
          SELECT id FROM "Appointment"
          WHERE "status" = 'PENDING' AND "customerId" IS NOT NULL
            AND "isWalkIn" = false AND "proposedStartTime" IS NULL
            AND "createdAt" <= (clock_timestamp() AT TIME ZONE 'UTC') - interval '60 seconds'
          ORDER BY "createdAt" LIMIT 100 FOR UPDATE SKIP LOCKED
        )
        RETURNING id
      `;
      for (const { id } of expired) {
        const booking = await this.prisma.appointment.findUnique({
          where: { id },
          select: {
            customerId: true,
            shop: { select: { name: true, ownerId: true } },
          },
        });
        if (!booking?.customerId) {
          this.logger.error(
            `Cannot notify customer for expired booking ${id}.`,
          );
          continue;
        }
        try {
          await this.notifications.create({
            userId: booking.customerId,
            title: 'Booking request timed out',
            body: `${booking.shop.name} did not respond within 60 seconds. Your request was cancelled.`,
            href: `/history/${id}`,
            appointmentId: id,
            push: true,
          });
          await this.notifications.create({
            userId: booking.shop.ownerId,
            title: 'Booking request timed out',
            body: 'A booking request was cancelled because it was not answered within 60 seconds.',
            href: '/barber/appointments',
            appointmentId: id,
          });
        } catch (error) {
          this.logger.error(
            `Could not notify users about expired booking ${id}`,
            error,
          );
        }
      }
    } catch (error) {
      this.logger.error('Approval expiry sweep failed', error);
    } finally {
      this.running = false;
    }
  }
}
