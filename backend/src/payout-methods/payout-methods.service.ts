import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PayoutReviewStatus, UserRole } from '../../generated/prisma/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ReviewPayoutMethodDto,
  SubmitPayoutMethodDto,
} from './payout-method.dto';

type PushNotice = { userId: string; title: string; body: string; href: string };
const BARBER_HREF = '/barber/payment-method';
const ADMIN_HREF = '/admin/payment-methods';

@Injectable()
export class PayoutMethodsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PayoutMethodsService.name);
  private timer: NodeJS.Timeout | null = null;
  private reminding = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    void this.remindMissing();
    this.timer = setInterval(() => void this.remindMissing(), 5 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private push(notices: PushNotice[]) {
    for (const notice of notices) {
      void this.notifications
        .sendPushToUser(notice.userId, {
          title: notice.title,
          body: notice.body,
          href: notice.href,
          channelId: 'booking-updates',
          data: { type: 'PAYOUT_METHOD', href: notice.href },
        })
        .catch((error: unknown) => {
          this.logger.error(
            'Could not deliver a payout method push notification',
            error instanceof Error ? error.stack : String(error),
          );
        });
    }
  }

  async getMine(ownerId: string) {
    const method = await this.prisma.barberPayoutMethod.findUnique({
      where: { ownerId },
      select: {
        accountName: true,
        upiId: true,
        status: true,
        revision: true,
        rejectionReason: true,
        submittedAt: true,
        reviewedAt: true,
      },
    });
    return (
      method ?? {
        accountName: null,
        upiId: null,
        status: PayoutReviewStatus.NOT_SUBMITTED,
        revision: 0,
        rejectionReason: null,
        submittedAt: null,
        reviewedAt: null,
      }
    );
  }

  async submit(ownerId: string, dto: SubmitPayoutMethodDto) {
    const result = await this.prisma.$transaction(async (tx) => {
      const [owner, admins] = await Promise.all([
        tx.user.findUniqueOrThrow({
          where: { id: ownerId },
          select: { name: true },
        }),
        tx.user.findMany({
          where: { role: UserRole.ADMIN },
          select: { id: true },
        }),
      ]);
      if (admins.length === 0) {
        throw new ServiceUnavailableException(
          'No administrator is available to review payment methods.',
        );
      }

      const method = await tx.barberPayoutMethod.upsert({
        where: { ownerId },
        create: {
          ownerId,
          accountName: dto.accountName.trim(),
          upiId: dto.upiId.trim(),
          status: PayoutReviewStatus.IN_REVIEW,
          revision: 1,
          submittedAt: new Date(),
        },
        update: {
          accountName: dto.accountName.trim(),
          upiId: dto.upiId.trim(),
          status: PayoutReviewStatus.IN_REVIEW,
          revision: { increment: 1 },
          rejectionReason: null,
          reviewedAt: null,
          reviewedById: null,
          submittedAt: new Date(),
        },
        select: {
          accountName: true,
          upiId: true,
          status: true,
          revision: true,
          rejectionReason: true,
          submittedAt: true,
          reviewedAt: true,
        },
      });
      const notices: PushNotice[] = [
        {
          userId: ownerId,
          title: 'Payment method submitted',
          body: 'Your UPI details are in review. We will notify you when they are reviewed.',
          href: BARBER_HREF,
        },
        ...admins.map((admin) => ({
          userId: admin.id,
          title: 'Payment method needs review',
          body: `${owner.name} submitted payment details for review.`,
          href: ADMIN_HREF,
        })),
      ];
      await tx.notification.createMany({ data: notices });
      return { method, notices };
    });
    this.push(result.notices);
    return result.method;
  }

  async listReviews() {
    return this.prisma.barberPayoutMethod.findMany({
      where: { status: { not: PayoutReviewStatus.NOT_SUBMITTED } },
      orderBy: [{ status: 'asc' }, { submittedAt: 'desc' }],
      select: {
        id: true,
        ownerId: true,
        accountName: true,
        upiId: true,
        status: true,
        revision: true,
        rejectionReason: true,
        submittedAt: true,
        reviewedAt: true,
        owner: {
          select: {
            name: true,
            email: true,
            phone: true,
            shops: {
              select: { id: true, name: true, phone: true, email: true },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });
  }

  async review(adminId: string, id: string, dto: ReviewPayoutMethodDto) {
    const reason = dto.reason?.trim();
    if (dto.decision === 'REJECTED' && (!reason || reason.length < 3)) {
      throw new BadRequestException('Enter a reason for rejection.');
    }
    const notices = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.barberPayoutMethod.updateMany({
        where: {
          id,
          status: PayoutReviewStatus.IN_REVIEW,
          revision: dto.revision,
        },
        data: {
          status: dto.decision,
          rejectionReason: dto.decision === 'REJECTED' ? reason : null,
          reviewedAt: new Date(),
          reviewedById: adminId,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This payment method changed or was already reviewed. Refresh and try again.',
        );
      }
      const method = await tx.barberPayoutMethod.findUniqueOrThrow({
        where: { id },
        select: { ownerId: true, owner: { select: { name: true } } },
      });
      const admins = await tx.user.findMany({
        where: { role: UserRole.ADMIN },
        select: { id: true },
      });
      const approved = dto.decision === 'APPROVED';
      const messages: PushNotice[] = [
        {
          userId: method.ownerId,
          title: approved
            ? 'Payment method approved'
            : 'Payment method rejected',
          body: approved
            ? 'Your payment details passed admin review. Automatic payouts are not yet enabled.'
            : `Your payment details need updating: ${reason}`,
          href: BARBER_HREF,
        },
        ...admins.map((admin) => ({
          userId: admin.id,
          title: approved
            ? 'Payment method approved'
            : 'Payment method rejected',
          body: `${method.owner.name}'s payment details were ${approved ? 'approved' : 'rejected'}.`,
          href: ADMIN_HREF,
        })),
      ];
      await tx.notification.createMany({ data: messages });
      return messages;
    });
    this.push(notices);
    return { ok: true };
  }

  async remindMissing() {
    if (this.reminding) return;
    this.reminding = true;
    try {
      const owners = await this.prisma.user.findMany({
        where: {
          role: UserRole.BARBER,
          routeAccount: { is: null },
          OR: [
            { payoutMethod: { is: null } },
            {
              payoutMethod: {
                is: {
                  status: PayoutReviewStatus.NOT_SUBMITTED,
                  reminderSentAt: null,
                },
              },
            },
          ],
        },
        select: { id: true },
      });
      for (const owner of owners) {
        try {
          const notice = await this.prisma.$transaction(async (tx) => {
            await tx.barberPayoutMethod.upsert({
              where: { ownerId: owner.id },
              create: { ownerId: owner.id },
              update: {},
            });
            const claimed = await tx.barberPayoutMethod.updateMany({
              where: {
                ownerId: owner.id,
                status: PayoutReviewStatus.NOT_SUBMITTED,
                reminderSentAt: null,
              },
              data: { reminderSentAt: new Date() },
            });
            if (claimed.count !== 1) return null;
            const message: PushNotice = {
              userId: owner.id,
              title: 'Complete your payment method',
              body: 'Add your UPI ID under Profile > Payment method. Update the app if you do not see this option.',
              href: '/profile',
            };
            await tx.notification.create({ data: message });
            return message;
          });
          if (notice) this.push([notice]);
        } catch (error) {
          this.logger.error(
            'Could not create a payment method reminder',
            error instanceof Error ? error.stack : String(error),
          );
        }
      }
    } catch (error) {
      this.logger.error(
        'Could not scan for missing payment methods',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.reminding = false;
    }
  }
}
