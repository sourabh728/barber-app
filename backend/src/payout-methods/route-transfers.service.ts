import {
  ConflictException,
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  AppointmentPaymentStatus,
  AppointmentStatus,
  UserRole,
} from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { ManualSettlementDto } from './route-account.dto';
import { CancellationSettlementDto } from './cancellation-settlement.dto';

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const BARBER_MINIMUM_PAISE = 50_000;
const VPA_MAXIMUM_PAISE = 10_000_000;

export function validManualBooking(booking: {
  isWalkIn: boolean;
  completedAt: Date | null;
  payoutManualReview: boolean;
  razorpayPaymentId: string | null;
  razorpayOrderId: string | null;
  paymentAmountPaise: number | null;
  paymentAdvancePaise: number | null;
  paymentPlatformFeePaise: number | null;
}) {
  return (
    !booking.isWalkIn &&
    !!booking.completedAt &&
    booking.completedAt <= new Date() &&
    !booking.payoutManualReview &&
    !!booking.razorpayPaymentId &&
    !!booking.razorpayOrderId &&
    booking.paymentAmountPaise !== null &&
    booking.paymentAdvancePaise !== null &&
    booking.paymentPlatformFeePaise !== null &&
    booking.paymentAmountPaise > 0 &&
    booking.paymentAdvancePaise > 0 &&
    booking.paymentPlatformFeePaise >= 0 &&
    booking.paymentAdvancePaise + booking.paymentPlatformFeePaise <=
      booking.paymentAmountPaise
  );
}

const manualBookingSelect = {
  id: true,
  isWalkIn: true,
  status: true,
  paymentStatus: true,
  completedAt: true,
  payoutManualReview: true,
  razorpayPaymentId: true,
  razorpayOrderId: true,
  paymentAmountPaise: true,
  paymentAdvancePaise: true,
  paymentPlatformFeePaise: true,
  shop: {
    select: { name: true, ownerId: true, owner: { select: { name: true } } },
  },
} as const;

export function mostRecentSixPmIst(now: Date) {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const today =
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
      18,
    ) - IST_OFFSET_MS;
  return new Date(now.getTime() < today ? today - DAY_MS : today);
}

@Injectable()
export class RouteTransfersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RouteTransfersService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    if (this.config.get<string>('ROUTE_TRANSFERS_ENABLED') !== 'true') return;
    void this.scheduledRun();
    this.timer = setInterval(() => void this.scheduledRun(), 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async scheduledRun() {
    let cutoff: Date | null = null;
    let leaseId: string | null = null;
    try {
      const { authorization } = this.settings();
      await this.refreshPending(authorization);
      cutoff = mostRecentSixPmIst(new Date());
      await this.prisma.routePayoutRun.upsert({
        where: { cutoffAt: cutoff },
        create: { cutoffAt: cutoff, status: 'WAITING' },
        update: {},
      });
      leaseId = randomUUID();
      const claimed = await this.prisma.routePayoutRun.updateMany({
        where: {
          cutoffAt: cutoff,
          OR: [
            { status: 'WAITING' },
            {
              status: 'FAILED',
              startedAt: { lt: new Date(Date.now() - 60_000) },
            },
            {
              status: 'RUNNING',
              startedAt: { lt: new Date(Date.now() - 2 * 60 * 60_000) },
            },
          ],
        },
        data: {
          status: 'RUNNING',
          startedAt: new Date(),
          leaseId,
          failure: null,
        },
      });
      if (!claimed.count) return;
      await this.run(false, undefined, cutoff);
      await this.prisma.routePayoutRun.updateMany({
        where: { cutoffAt: cutoff, status: 'RUNNING', leaseId },
        data: { status: 'COMPLETED' },
      });
    } catch (error) {
      this.logger.error('Scheduled Route transfer run failed', error);
      if (cutoff && leaseId) {
        try {
          await this.prisma.routePayoutRun.updateMany({
            where: { cutoffAt: cutoff, status: 'RUNNING', leaseId },
            data: {
              status: 'FAILED',
              failure: 'Scheduled payout run failed; see server logs.',
            },
          });
        } catch (recordError) {
          this.logger.error(
            'Could not record the failed payout run',
            recordError,
          );
        }
      }
    }
  }

  private settings() {
    if (this.config.get<string>('ROUTE_TRANSFERS_ENABLED') !== 'true') {
      throw new ServiceUnavailableException('Route transfers are disabled.');
    }
    const rawStart = this.config.get<string>('ROUTE_PAYOUTS_START_AT')?.trim();
    const start =
      rawStart &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
        rawStart,
      )
        ? new Date(rawStart)
        : null;
    if (!start || !Number.isFinite(start.getTime())) {
      throw new ServiceUnavailableException(
        'Route payout start time is not configured.',
      );
    }
    const keyId = this.config.get<string>('RAZORPAY_KEY_ID')?.trim();
    const secret = this.config.get<string>('RAZORPAY_KEY_SECRET')?.trim();
    if (!keyId || !secret)
      throw new ServiceUnavailableException(
        'Razorpay credentials are not configured.',
      );
    return {
      start,
      authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
    };
  }

  async list() {
    return this.prisma.routeTransfer.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        items: {
          select: { appointmentId: true, paymentId: true, amountPaise: true },
        },
      },
    });
  }

  async cancellationSettlements() {
    const [pending, history] = await Promise.all([
      this.prisma.cancellationSettlement.findMany({
        where: { OR: [{ refundRecordedAt: null }, { barberRecordedAt: null }] },
        orderBy: { cancelledAt: 'asc' },
      }),
      this.prisma.cancellationSettlement.findMany({
        where: {
          refundRecordedAt: { not: null },
          barberRecordedAt: { not: null },
        },
        orderBy: { cancelledAt: 'desc' },
        take: 100,
      }),
    ]);
    return { pending, history };
  }

  async recordCancellationSettlement(
    id: string,
    dto: CancellationSettlementDto,
    adminId: string,
  ) {
    const reference = dto.reference.trim();
    if (!reference)
      throw new BadRequestException('Enter the payment reference.');
    const refund = dto.kind === 'refund';
    const result = await this.prisma.cancellationSettlement.updateMany({
      where: {
        id,
        ...(refund ? { refundRecordedAt: null } : { barberRecordedAt: null }),
      },
      data: refund
        ? {
            refundReference: reference,
            refundRecordedAt: new Date(),
            refundRecordedById: adminId,
          }
        : {
            barberReference: reference,
            barberRecordedAt: new Date(),
            barberRecordedById: adminId,
          },
    });
    if (result.count !== 1)
      throw new ConflictException(
        'This payment was already recorded or the cancellation was not found. Refresh and reconcile before paying.',
      );
    return { recorded: true };
  }

  async manualSettlements() {
    const bookings = await this.prisma.appointment.findMany({
      where: {
        status: AppointmentStatus.COMPLETED,
        paymentStatus: AppointmentPaymentStatus.PAID,
        isWalkIn: false,
      },
      select: manualBookingSelect,
      orderBy: [{ completedAt: 'asc' }, { id: 'asc' }],
    });
    const items = await this.prisma.routeTransferItem.findMany({
      where: {
        kind: 'BARBER',
        appointmentId: { in: bookings.map((b) => b.id) },
      },
      select: { appointmentId: true },
    });
    const reserved = new Set(items.map((item) => item.appointmentId));
    const groups = new Map<
      string,
      {
        ownerId: string;
        ownerName: string;
        shopNames: string[];
        pendingPaise: number;
        bookingCount: number;
        batchPaise: number;
        bookings: {
          id: string;
          shopName: string;
          paymentId: string;
          amountPaise: number;
        }[];
      }
    >();
    let reviewCount = 0;
    const reviewBookings: {
      id: string;
      ownerName: string;
      shopName: string;
      paymentId: string | null;
      advancePaise: number | null;
    }[] = [];
    for (const booking of bookings) {
      if (reserved.has(booking.id)) continue;
      if (
        !validManualBooking(booking) ||
        !booking.razorpayPaymentId ||
        !booking.paymentAdvancePaise
      ) {
        reviewCount++;
        if (reviewBookings.length < 100) {
          reviewBookings.push({
            id: booking.id,
            ownerName: booking.shop.owner.name,
            shopName: booking.shop.name,
            paymentId: booking.razorpayPaymentId,
            advancePaise: booking.paymentAdvancePaise,
          });
        }
        continue;
      }
      const ownerId = booking.shop.ownerId;
      const group = groups.get(ownerId) ?? {
        ownerId,
        ownerName: booking.shop.owner.name,
        shopNames: [],
        pendingPaise: 0,
        bookingCount: 0,
        batchPaise: 0,
        bookings: [],
      };
      group.pendingPaise += booking.paymentAdvancePaise;
      group.bookingCount++;
      if (!group.shopNames.includes(booking.shop.name)) {
        group.shopNames.push(booking.shop.name);
      }
      if (
        group.bookings.length < 250 &&
        group.batchPaise + booking.paymentAdvancePaise <= 2_147_483_647
      ) {
        group.batchPaise += booking.paymentAdvancePaise;
        group.bookings.push({
          id: booking.id,
          shopName: booking.shop.name,
          paymentId: booking.razorpayPaymentId,
          amountPaise: booking.paymentAdvancePaise,
        });
      }
      groups.set(ownerId, group);
    }
    const history = await this.prisma.routeTransfer.findMany({
      where: { kind: 'BARBER', status: 'MANUAL_SETTLED' },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        recipientOwnerId: true,
        amountPaise: true,
        manualReference: true,
        requestedById: true,
        createdAt: true,
      },
    });
    const owners = await this.prisma.user.findMany({
      where: { id: { in: history.map((entry) => entry.recipientOwnerId) } },
      select: { id: true, name: true },
    });
    const names = new Map(owners.map((owner) => [owner.id, owner.name]));
    return {
      manualEnabled:
        this.config.get<string>('ROUTE_TRANSFERS_ENABLED') !== 'true',
      reviewCount,
      reviewBookings,
      groups: [...groups.values()].sort((a, b) =>
        a.ownerName.localeCompare(b.ownerName),
      ),
      history: history.map((entry) => ({
        ...entry,
        ownerName: names.get(entry.recipientOwnerId) ?? entry.recipientOwnerId,
      })),
    };
  }

  async recordManualSettlement(dto: ManualSettlementDto, adminId: string) {
    if (this.config.get<string>('ROUTE_TRANSFERS_ENABLED') === 'true') {
      throw new ConflictException(
        'Disable Route transfers before recording manual settlements.',
      );
    }
    if (
      !dto.bookingIds.length ||
      new Set(dto.bookingIds).size !== dto.bookingIds.length ||
      dto.paymentIds.length !== dto.bookingIds.length ||
      new Set(dto.paymentIds).size !== dto.paymentIds.length
    ) {
      throw new ConflictException('Invalid booking selection.');
    }
    const expectedPayments = new Map(
      dto.bookingIds.map((id, index) => [id, dto.paymentIds[index]]),
    );
    const cutoff = new Date();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const entries: {
          appointmentId: string;
          kind: string;
          amountPaise: number;
          paymentId: string;
          orderId: string;
          capturedPaise: number;
        }[] = [];
        for (const id of [...dto.bookingIds].sort()) {
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "Appointment" WHERE id = ${id} FOR UPDATE`;
          if (!locked.length)
            throw new ConflictException('A booking no longer exists.');
          const booking = await tx.appointment.findUniqueOrThrow({
            where: { id },
            select: manualBookingSelect,
          });
          if (
            booking.status !== AppointmentStatus.COMPLETED ||
            booking.paymentStatus !== AppointmentPaymentStatus.PAID ||
            booking.shop.ownerId !== dto.ownerId ||
            !validManualBooking(booking) ||
            !booking.razorpayPaymentId ||
            booking.razorpayPaymentId !== expectedPayments.get(id) ||
            !booking.razorpayOrderId ||
            !booking.paymentAmountPaise ||
            !booking.paymentAdvancePaise ||
            !booking.completedAt ||
            booking.completedAt > cutoff
          ) {
            throw new ConflictException(
              'A booking changed. Refresh and reconcile before recording payment.',
            );
          }
          const previous = await tx.routeTransferItem.findUnique({
            where: {
              appointmentId_kind: { appointmentId: id, kind: 'BARBER' },
            },
          });
          if (previous)
            throw new ConflictException(
              'A booking is already settled or reserved. Refresh and reconcile.',
            );
          entries.push({
            appointmentId: id,
            kind: 'BARBER',
            amountPaise: booking.paymentAdvancePaise,
            paymentId: booking.razorpayPaymentId,
            orderId: booking.razorpayOrderId,
            capturedPaise: booking.paymentAmountPaise,
          });
        }
        const amount = entries.reduce((sum, item) => sum + item.amountPaise, 0);
        if (amount !== dto.amountPaise || amount > 2_147_483_647) {
          throw new ConflictException(
            'The amount changed. Refresh and reconcile before recording payment.',
          );
        }
        return tx.routeTransfer.create({
          data: {
            recipientAccountId: '',
            recipientOwnerId: dto.ownerId,
            kind: 'BARBER',
            amountPaise: amount,
            status: 'MANUAL_SETTLED',
            manualReference: dto.reference.trim(),
            requestedById: adminId,
            cutoffAt: cutoff,
            items: { create: entries },
          },
        });
      });
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A booking was settled or reserved concurrently. Refresh and reconcile.',
        );
      }
      throw error;
    }
  }

  async retryUnavailable(id: string, adminId: string) {
    const { authorization } = this.settings();
    const transfer = await this.prisma.routeTransfer.findUnique({
      where: { id },
    });
    if (!transfer || transfer.status !== 'HELD_UNAVAILABLE') {
      throw new ConflictException(
        'Only transfers held before submission for a missing linked account can be retried.',
      );
    }
    if (transfer.amountPaise > VPA_MAXIMUM_PAISE) {
      throw new ConflictException(
        'This transfer exceeds the VPA limit and requires manual review.',
      );
    }
    const recipients = await this.prisma.routeAccount.findMany({
      where:
        transfer.kind === 'ADMIN'
          ? {
              owner: { role: UserRole.ADMIN },
              state: 'ACTIVE',
              razorpayAccountId: { not: null },
            }
          : {
              ownerId: transfer.recipientOwnerId,
              state: 'ACTIVE',
              razorpayAccountId: { not: null },
            },
      select: { ownerId: true, razorpayAccountId: true },
    });
    if (recipients.length !== 1 || !recipients[0].razorpayAccountId) {
      throw new ConflictException(
        'A uniquely selected active linked account is required.',
      );
    }
    const changed = await this.prisma.routeTransfer.updateMany({
      where: { id, status: 'HELD_UNAVAILABLE', razorpayTransferId: null },
      data: {
        status: 'RESERVED',
        failure: null,
        requestedById: adminId,
        recipientOwnerId: recipients[0].ownerId,
        recipientAccountId: recipients[0].razorpayAccountId,
      },
    });
    if (!changed.count)
      throw new ConflictException(
        'This transfer changed. Refresh and try again.',
      );
    await this.dispatch(id, authorization);
    return this.prisma.routeTransfer.findUniqueOrThrow({ where: { id } });
  }

  private async notifyReview(transferId: string, reason: string) {
    const admins = await this.prisma.user.findMany({
      where: { role: UserRole.ADMIN },
      select: { id: true },
    });
    if (!admins.length) {
      this.logger.error(
        `Transfer ${transferId} requires manual review, but no administrator exists.`,
      );
      return;
    }
    await this.prisma.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        title: 'Route payout requires review',
        body: `Reference ${transferId} requires manual review: ${reason}`,
        href: '/admin/payment-methods',
      })),
    });
  }

  private async markReview(id: string, reason: string) {
    const changed = await this.prisma.routeTransfer.updateMany({
      where: { id, status: { in: ['RESERVED', 'DISPATCHING', 'PENDING'] } },
      data: { status: 'MANUAL_REVIEW', failure: reason },
    });
    if (changed.count) await this.notifyReview(id, reason);
  }

  private async refreshPending(authorization: string) {
    const transfers = await this.prisma.routeTransfer.findMany({
      where: { status: 'PENDING', razorpayTransferId: { not: null } },
      select: { id: true, razorpayTransferId: true },
    });
    for (const transfer of transfers) {
      try {
        const response = await fetch(
          `https://api.razorpay.com/v1/transfers/${encodeURIComponent(transfer.razorpayTransferId!)}`,
          {
            headers: { Authorization: authorization },
            signal: AbortSignal.timeout(15_000),
          },
        );
        const result: unknown = await response.json();
        if (
          !response.ok ||
          typeof result !== 'object' ||
          result === null ||
          !('id' in result) ||
          result.id !== transfer.razorpayTransferId ||
          !('status' in result) ||
          typeof result.status !== 'string'
        ) {
          throw new Error(
            `Razorpay status request failed with HTTP ${response.status}`,
          );
        }
        if (result.status === 'processed') {
          await this.prisma.routeTransfer.updateMany({
            where: { id: transfer.id, status: 'PENDING' },
            data: { status: 'PROCESSED' },
          });
        } else if (
          ['failed', 'reversed', 'partially_reversed'].includes(result.status)
        ) {
          await this.markReview(
            transfer.id,
            `Razorpay reports transfer status ${result.status}.`,
          );
        }
      } catch (error) {
        this.logger.error(
          `Could not refresh Route transfer ${transfer.id}`,
          error,
        );
      }
    }
  }

  async run(manual: boolean, requestedById?: string, scheduledCutoff?: Date) {
    const { start, authorization } = this.settings();
    if (this.running)
      throw new ConflictException('A payout run is already in progress.');
    this.running = true;
    try {
      await this.refreshPending(authorization);
      const reserved = await this.prisma.routeTransfer.findMany({
        where: { status: 'RESERVED' },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      let resumedCreated = 0;
      let resumedHeld = 0;
      for (const transfer of reserved) {
        const status = await this.dispatch(transfer.id, authorization);
        if (status === 'MANUAL_REVIEW') resumedHeld++;
        else if (status !== 'SKIPPED') resumedCreated++;
      }
      const cutoff = manual
        ? new Date()
        : (scheduledCutoff ?? mostRecentSixPmIst(new Date()));
      const appointments = await this.prisma.appointment.findMany({
        where: {
          status: AppointmentStatus.COMPLETED,
          paymentStatus: AppointmentPaymentStatus.PAID,
          completedAt: { gte: start, lte: cutoff },
          payoutManualReview: false,
        },
        select: {
          id: true,
          paymentAdvancePaise: true,
          paymentPlatformFeePaise: true,
          paymentAmountPaise: true,
          razorpayPaymentId: true,
          razorpayOrderId: true,
          shop: { select: { ownerId: true } },
        },
      });
      if (!appointments.length)
        return {
          cutoff,
          created: resumedCreated,
          held: resumedHeld,
          belowMinimum: 0,
        };
      const previous = await this.prisma.routeTransferItem.findMany({
        where: { appointmentId: { in: appointments.map((item) => item.id) } },
        select: { appointmentId: true, kind: true },
      });
      const used = new Set(
        previous.map((item) => `${item.appointmentId}:${item.kind}`),
      );
      const ownerIds = [
        ...new Set(appointments.map((item) => item.shop.ownerId)),
      ];
      const accounts = await this.prisma.routeAccount.findMany({
        where: {
          ownerId: { in: ownerIds },
          state: 'ACTIVE',
          razorpayAccountId: { not: null },
        },
        select: { ownerId: true, razorpayAccountId: true },
      });
      const barberAccounts = new Map(
        accounts.map((account) => [account.ownerId, account.razorpayAccountId]),
      );
      const admins = await this.prisma.routeAccount.findMany({
        where: {
          owner: { role: UserRole.ADMIN },
          state: 'ACTIVE',
          razorpayAccountId: { not: null },
        },
        select: { ownerId: true, razorpayAccountId: true },
      });
      type Entry = {
        appointmentId: string;
        amountPaise: number;
        paymentId: string;
        orderId: string;
        capturedPaise: number;
      };
      type Group = {
        kind: 'BARBER' | 'ADMIN';
        ownerId: string;
        accountId: string;
        entries: Entry[];
        manualReason?: string;
      };
      const groups = new Map<string, Group>();
      let belowMinimum = 0;
      let held = resumedHeld;
      const add = (
        kind: Group['kind'],
        ownerId: string,
        accountId: string,
        entry: Entry,
        manualReason?: string,
      ) => {
        const key = `${kind}:${ownerId}:${manualReason ? entry.appointmentId : 'normal'}`;
        const group = groups.get(key) ?? {
          kind,
          ownerId,
          accountId,
          entries: [],
          manualReason,
        };
        group.entries.push(entry);
        groups.set(key, group);
      };
      for (const appointment of appointments) {
        const {
          razorpayOrderId,
          razorpayPaymentId,
          paymentAmountPaise,
          paymentAdvancePaise,
          paymentPlatformFeePaise,
        } = appointment;
        if (
          !razorpayOrderId ||
          !razorpayPaymentId ||
          paymentAmountPaise === null ||
          paymentAdvancePaise === null ||
          paymentPlatformFeePaise === null ||
          paymentAmountPaise <= 0 ||
          paymentAdvancePaise <= 0 ||
          paymentPlatformFeePaise < 0 ||
          paymentAdvancePaise + paymentPlatformFeePaise > paymentAmountPaise
        ) {
          const marked = await this.prisma.appointment.updateMany({
            where: { id: appointment.id, payoutManualReview: false },
            data: { payoutManualReview: true },
          });
          if (marked.count) {
            held++;
            await this.notifyReview(
              appointment.id,
              'The booking has incomplete or inconsistent payment details.',
            );
          }
          continue;
        }
        const base = {
          appointmentId: appointment.id,
          paymentId: razorpayPaymentId,
          orderId: razorpayOrderId,
          capturedPaise: paymentAmountPaise,
        };
        if (
          !used.has(`${appointment.id}:BARBER`) &&
          appointment.paymentAdvancePaise &&
          appointment.paymentAdvancePaise > 0
        ) {
          add(
            'BARBER',
            appointment.shop.ownerId,
            barberAccounts.get(appointment.shop.ownerId) ?? '',
            {
              ...base,
              amountPaise: appointment.paymentAdvancePaise,
            },
          );
        }
        if (
          !used.has(`${appointment.id}:ADMIN`) &&
          appointment.paymentPlatformFeePaise &&
          appointment.paymentPlatformFeePaise > 0
        ) {
          const admin = admins.length === 1 ? admins[0] : null;
          if (appointment.paymentPlatformFeePaise < 100) {
            belowMinimum++;
            add(
              'ADMIN',
              admin?.ownerId ?? 'unassigned-admin',
              admin?.razorpayAccountId ?? '',
              {
                ...base,
                amountPaise: appointment.paymentPlatformFeePaise,
              },
              'The individual admin fee is below ₹1 and requires manual reconciliation.',
            );
          } else {
            add(
              'ADMIN',
              admin?.ownerId ?? 'unassigned-admin',
              admin?.razorpayAccountId ?? '',
              {
                ...base,
                amountPaise: appointment.paymentPlatformFeePaise,
              },
            );
          }
        }
      }

      let created = resumedCreated;
      for (const group of groups.values()) {
        const amount = group.entries.reduce(
          (sum, item) => sum + item.amountPaise,
          0,
        );
        if (!Number.isSafeInteger(amount) || amount > 2_147_483_647) {
          throw new ServiceUnavailableException(
            'The accumulated transfer is too large and requires manual review.',
          );
        }
        if (
          group.kind === 'BARBER' &&
          !manual &&
          amount < BARBER_MINIMUM_PAISE
        ) {
          belowMinimum++;
          continue;
        }
        const failure =
          group.manualReason ??
          (!group.accountId
            ? 'No uniquely selected active linked account; manual review is required.'
            : amount > VPA_MAXIMUM_PAISE
              ? 'The accumulated amount exceeds the VPA transfer limit; manual review is required.'
              : null);
        const transfer = await this.prisma.routeTransfer.create({
          data: {
            recipientAccountId: group.accountId,
            recipientOwnerId: group.ownerId,
            kind: group.kind,
            amountPaise: amount,
            status: group.manualReason
              ? 'MANUAL_REVIEW'
              : !group.accountId
                ? 'HELD_UNAVAILABLE'
                : failure
                  ? 'MANUAL_REVIEW'
                  : 'RESERVED',
            failure,
            cutoffAt: cutoff,
            requestedById: manual ? requestedById : null,
            items: {
              create: group.entries.map((entry) => ({
                ...entry,
                kind: group.kind,
              })),
            },
          },
        });
        if (failure) {
          held++;
          await this.notifyReview(transfer.id, failure);
          continue;
        }
        const status = await this.dispatch(transfer.id, authorization);
        if (status === 'MANUAL_REVIEW') held++;
        else if (status !== 'SKIPPED') created++;
      }
      return { cutoff, created, held, belowMinimum };
    } finally {
      this.running = false;
    }
  }

  private async dispatch(id: string, authorization: string) {
    const claimed = await this.prisma.routeTransfer.updateMany({
      where: { id, status: 'RESERVED' },
      data: { status: 'DISPATCHING' },
    });
    if (!claimed.count) return 'SKIPPED';
    const transfer = await this.prisma.routeTransfer.findUniqueOrThrow({
      where: { id },
      include: { items: true },
    });
    try {
      for (let offset = 0; offset < transfer.items.length; offset += 8) {
        await Promise.all(
          transfer.items.slice(offset, offset + 8).map(async (item) => {
            const response = await fetch(
              `https://api.razorpay.com/v1/payments/${encodeURIComponent(item.paymentId)}`,
              {
                headers: { Authorization: authorization },
                signal: AbortSignal.timeout(15_000),
              },
            );
            const payment: unknown = await response.json();
            if (
              !response.ok ||
              typeof payment !== 'object' ||
              payment === null ||
              !('id' in payment) ||
              payment.id !== item.paymentId ||
              !('order_id' in payment) ||
              payment.order_id !== item.orderId ||
              !('amount' in payment) ||
              payment.amount !== item.capturedPaise ||
              !('amount_refunded' in payment) ||
              payment.amount_refunded !== 0 ||
              !('currency' in payment) ||
              payment.currency !== 'INR' ||
              !('status' in payment) ||
              payment.status !== 'captured'
            ) {
              throw new Error(
                'A booking payment is not fully captured or has been refunded.',
              );
            }
          }),
        );
      }
      await this.prisma.$transaction(
        async (tx) => {
          const orderedItems = [...transfer.items].sort((a, b) =>
            a.appointmentId.localeCompare(b.appointmentId),
          );
          for (const item of orderedItems) {
            const locked = await tx.$queryRaw<
              { id: string }[]
            >`SELECT id FROM "Appointment" WHERE id = ${item.appointmentId} FOR UPDATE`;
            if (!locked.length) throw new Error('A booking no longer exists.');
            const booking = await tx.appointment.findUniqueOrThrow({
              where: { id: item.appointmentId },
              select: {
                status: true,
                paymentStatus: true,
                razorpayPaymentId: true,
                razorpayOrderId: true,
                paymentAmountPaise: true,
                paymentAdvancePaise: true,
                paymentPlatformFeePaise: true,
                payoutManualReview: true,
                completedAt: true,
                shop: { select: { ownerId: true } },
              },
            });
            if (
              booking.status !== AppointmentStatus.COMPLETED ||
              booking.paymentStatus !== AppointmentPaymentStatus.PAID ||
              booking.payoutManualReview ||
              !booking.completedAt ||
              booking.completedAt > transfer.cutoffAt ||
              booking.razorpayPaymentId !== item.paymentId ||
              booking.razorpayOrderId !== item.orderId ||
              booking.paymentAmountPaise !== item.capturedPaise ||
              (transfer.kind === 'BARBER' &&
                (booking.shop.ownerId !== transfer.recipientOwnerId ||
                  booking.paymentAdvancePaise !== item.amountPaise)) ||
              (transfer.kind === 'ADMIN' &&
                booking.paymentPlatformFeePaise !== item.amountPaise)
            ) {
              throw new Error(
                'A booking changed after this transfer was reserved.',
              );
            }
          }
          await tx.$queryRaw`SELECT "ownerId" FROM "RouteAccount" WHERE "ownerId" = ${transfer.recipientOwnerId} FOR UPDATE`;
          const recipient = await tx.routeAccount.findUnique({
            where: { ownerId: transfer.recipientOwnerId },
          });
          if (
            !recipient ||
            recipient.state !== 'ACTIVE' ||
            recipient.razorpayAccountId !== transfer.recipientAccountId
          ) {
            throw new Error(
              'The linked account changed after this transfer was reserved.',
            );
          }
          const response = await fetch(
            'https://api.razorpay.com/v1/transfers',
            {
              method: 'POST',
              signal: AbortSignal.timeout(20_000),
              headers: {
                Authorization: authorization,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                account: transfer.recipientAccountId,
                amount: transfer.amountPaise,
                currency: 'INR',
                notes: { payout_batch_id: transfer.id },
              }),
            },
          );
          const result: unknown = await response.json();
          if (
            !response.ok ||
            typeof result !== 'object' ||
            result === null ||
            !('id' in result) ||
            typeof result.id !== 'string' ||
            !/^trf_[A-Za-z0-9]+$/.test(result.id) ||
            !('status' in result) ||
            typeof result.status !== 'string' ||
            !('recipient' in result) ||
            result.recipient !== transfer.recipientAccountId ||
            !('amount' in result) ||
            result.amount !== transfer.amountPaise ||
            !('currency' in result) ||
            result.currency !== 'INR'
          ) {
            throw new Error(
              `Razorpay transfer outcome is uncertain (HTTP ${response.status}).`,
            );
          }
          const status =
            result.status === 'processed'
              ? 'PROCESSED'
              : ['created', 'pending'].includes(result.status)
                ? 'PENDING'
                : 'MANUAL_REVIEW';
          await tx.routeTransfer.updateMany({
            where: { id, status: 'DISPATCHING' },
            data: {
              status,
              razorpayTransferId: result.id,
              failure:
                status === 'MANUAL_REVIEW'
                  ? `Razorpay reports transfer status ${result.status}.`
                  : null,
            },
          });
        },
        { timeout: 45_000 },
      );
      const current = await this.prisma.routeTransfer.findUniqueOrThrow({
        where: { id },
      });
      if (current.status === 'MANUAL_REVIEW')
        await this.notifyReview(
          id,
          current.failure ?? 'Review the Razorpay transfer.',
        );
      return current.status;
    } catch (error) {
      this.logger.error(
        `Route transfer ${id} requires manual reconciliation`,
        error,
      );
      await this.markReview(
        id,
        'Check Razorpay before any retry; the transfer may have been created.',
      );
      return (
        await this.prisma.routeTransfer.findUniqueOrThrow({ where: { id } })
      ).status;
    }
  }
}
