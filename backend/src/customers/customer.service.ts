import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AppointmentPaymentStatus,
  AppointmentStatus,
} from '../../generated/prisma/enums';

import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { pointsToNumber, roundPoints } from '../verification/scoring';
import {
  calculateCancellation,
  CANCELLATION_POLICY_VERSION,
} from './cancellation-policy';
import { CancelAppointmentDto } from './dto/cancel-appointment.dto';

function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

type CustomerAppointmentRecord = {
  id: string;
  shopId: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  serviceName: string;
  staffId: string | null;
  priceInr: number;
  status: AppointmentStatus;
  paymentStatus: AppointmentPaymentStatus;
  razorpayPaymentId: string | null;
  date: Date;
  startTime: string;
  endTime: string;
  isWalkIn: boolean;
  proposedDate: Date | null;
  proposedStartTime: string | null;
  proposedEndTime: string | null;
  cancelReason?: string | null;
  arrivedAt: Date | null;
  actualStartAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  shop: { id: string; name: string };
  staff: { id: string; name: string } | null;
};

function serializeCustomerAppointment(appointment: CustomerAppointmentRecord) {
  return {
    id: appointment.id,
    shopId: appointment.shopId,
    shopName: appointment.shop.name,
    customerName: appointment.customerName,
    customerPhone: appointment.customerPhone,
    serviceName: appointment.serviceName,
    staffId: appointment.staffId,
    staffName: appointment.staff?.name ?? null,
    priceInr: appointment.priceInr,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus,
    paymentAwaitingCapture:
      appointment.paymentStatus === AppointmentPaymentStatus.PENDING &&
      appointment.razorpayPaymentId !== null,
    date: formatDateOnly(appointment.date),
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    isWalkIn: appointment.isWalkIn,
    proposedDate: appointment.proposedDate
      ? formatDateOnly(appointment.proposedDate)
      : null,
    proposedStartTime: appointment.proposedStartTime,
    proposedEndTime: appointment.proposedEndTime,
    cancelReason: appointment.cancelReason ?? null,
    arrivedAt: appointment.arrivedAt?.toISOString() ?? null,
    approvalRemainingMs:
      appointment.status === AppointmentStatus.PENDING &&
      appointment.customerId !== null &&
      !appointment.isWalkIn &&
      !appointment.proposedStartTime
        ? Math.max(
            0,
            Math.min(
              60_000,
              60_000 - (Date.now() - appointment.createdAt.getTime()),
            ),
          )
        : null,
    actualStartAt: appointment.actualStartAt?.toISOString() ?? null,
    createdAt: appointment.createdAt,
    updatedAt: appointment.updatedAt,
  };
}

const CUSTOMER_CANCELLABLE: AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
];

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Which appointments belong to the signed-in customer.
   *
   * `customerId` is the primary mechanism: a booking made by a registered
   * customer points at their user row. Because barber-created appointments
   * only capture free-text customer details, we additionally claim unassigned
   * rows (`customerId IS NULL`) whose `customerPhone` matches the customer's
   * own unique phone number. Rows already attributed to a different customer
   * are never matched by phone.
   */
  private async buildOwnedAppointmentsFilter(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, phone: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const phone = user.phone?.trim();

    if (!phone) {
      return { customerId: user.id };
    }

    return {
      OR: [{ customerId: user.id }, { customerId: null, customerPhone: phone }],
    };
  }

  /** Full booking history for the signed-in customer, newest first. */
  async listMyAppointments(userId: string, status?: AppointmentStatus) {
    const owned = await this.buildOwnedAppointmentsFilter(userId);

    const appointments = await this.prisma.appointment.findMany({
      where: {
        ...owned,
        ...(status ? { status } : {}),
      },
      include: {
        shop: { select: { id: true, name: true } },
        staff: { select: { id: true, name: true } },
      },
      orderBy: [{ date: 'desc' }, { startTime: 'desc' }, { createdAt: 'desc' }],
    });

    return appointments.map(serializeCustomerAppointment);
  }

  /**
   * Profile counters for the signed-in customer.
   *
   * - completedBookings: appointments marked COMPLETED
   * - totalBookings: every appointment ever attributed to them, including
   *   cancelled and rejected ones, so it matches the History screen length
   */
  async getMyStats(userId: string) {
    const owned = await this.buildOwnedAppointmentsFilter(userId);

    const [completedBookings, totalBookings, pointsAgg] = await Promise.all([
      this.prisma.appointment.count({
        where: { ...owned, status: AppointmentStatus.COMPLETED },
      }),
      this.prisma.appointment.count({ where: owned }),
      this.prisma.appointment.aggregate({
        where: { ...owned, bookingScore: { not: null } },
        _sum: { bookingScore: true },
        _count: { _all: true },
      }),
    ]);

    return {
      completedBookings,
      totalBookings,
      /** Sum of booking scores (base + punctuality) from completed/scored visits. */
      totalPoints: roundPoints(
        pointsToNumber(pointsAgg._sum.bookingScore) ?? 0,
      ),
      scoredBookings: pointsAgg._count._all,
    };
  }

  /** Single booking detail for the signed-in customer. */
  async getMyAppointment(userId: string, appointmentId: string) {
    const owned = await this.buildOwnedAppointmentsFilter(userId);

    const appointment = await this.prisma.appointment.findFirst({
      where: {
        id: appointmentId,
        ...owned,
      },
      include: {
        shop: { select: { id: true, name: true } },
        staff: { select: { id: true, name: true } },
      },
    });

    if (!appointment) {
      throw new NotFoundException('Appointment not found');
    }

    return serializeCustomerAppointment(appointment);
  }

  private async getCancellableAppointment(
    userId: string,
    appointmentId: string,
  ) {
    const owned = await this.buildOwnedAppointmentsFilter(userId);

    const existing = await this.prisma.appointment.findFirst({
      where: {
        id: appointmentId,
        ...owned,
      },
      include: {
        shop: { select: { id: true, name: true, ownerId: true } },
        staff: { select: { id: true, name: true } },
      },
    });

    if (!existing) {
      throw new NotFoundException('Appointment not found');
    }

    if (!CUSTOMER_CANCELLABLE.includes(existing.status)) {
      throw new BadRequestException(
        `Cannot cancel a booking with status ${existing.status}`,
      );
    }

    if (existing.actualStartAt) {
      throw new BadRequestException(
        'The service has started and cannot be cancelled.',
      );
    }
    return existing;
  }

  private cancellationQuote(
    existing: Awaited<ReturnType<CustomerService['getCancellableAppointment']>>,
    now: Date,
  ) {
    if (!existing.cancellationPolicyVersion) {
      return {
        policyVersion: null,
        paid: existing.paymentStatus === AppointmentPaymentStatus.PAID,
        quote: null,
      };
    }
    if (existing.cancellationPolicyVersion !== CANCELLATION_POLICY_VERSION) {
      throw new ConflictException(
        'This cancellation policy is unavailable. Please contact support.',
      );
    }
    const paid = existing.paymentStatus === AppointmentPaymentStatus.PAID;
    if (!paid) {
      calculateCancellation(
        existing.date,
        existing.startTime,
        existing.endTime,
        0,
        0,
        now,
      );
      return {
        policyVersion: CANCELLATION_POLICY_VERSION,
        paid: false,
        quote: null,
      };
    }
    const advance = existing.paymentAdvancePaise;
    const platformFee = existing.paymentPlatformFeePaise;
    const gatewayFee = existing.paymentGatewayFeePaise;
    if (
      advance === null ||
      advance <= 0 ||
      platformFee === null ||
      gatewayFee === null ||
      platformFee < 0 ||
      gatewayFee < 0 ||
      !existing.razorpayPaymentId ||
      existing.paymentAmountPaise !== advance + platformFee + gatewayFee
    ) {
      throw new BadRequestException(
        'Payment details need manual review. Contact support before cancelling.',
      );
    }
    return {
      policyVersion: CANCELLATION_POLICY_VERSION,
      paid: true,
      quote: calculateCancellation(
        existing.date,
        existing.startTime,
        existing.endTime,
        advance,
        platformFee + gatewayFee,
        now,
      ),
    };
  }

  async getCancellationQuote(userId: string, appointmentId: string) {
    const existing = await this.getCancellableAppointment(
      userId,
      appointmentId,
    );
    return this.cancellationQuote(existing, new Date());
  }

  async cancelMyAppointment(
    userId: string,
    appointmentId: string,
    expected?: CancelAppointmentDto,
  ) {
    const existing = await this.getCancellableAppointment(
      userId,
      appointmentId,
    );
    const now = new Date();
    const result = this.cancellationQuote(existing, now);
    if (
      result.quote &&
      (result.quote.penaltyPercent !== expected?.expectedPenaltyPercent ||
        result.quote.advancePaise !== expected?.expectedAdvancePaise ||
        result.quote.feesPaise !== expected?.expectedFeesPaise ||
        result.quote.refundPaise !== expected?.expectedRefundPaise)
    ) {
      throw new ConflictException(
        'Cancellation charges changed. Review the updated quote before confirming.',
      );
    }

    const appointment = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.appointment.updateMany({
        where: {
          id: existing.id,
          status: existing.status,
          updatedAt: existing.updatedAt,
          paymentStatus: existing.paymentStatus,
          razorpayPaymentId: existing.razorpayPaymentId,
          date: existing.date,
          startTime: existing.startTime,
          endTime: existing.endTime,
          cancellationPolicyVersion: existing.cancellationPolicyVersion,
          actualStartAt: null,
        },
        data: {
          status: AppointmentStatus.CANCELLED,
          customerId: existing.customerId ?? userId,
          cancelReason: 'Cancelled by customer',
          customerCancelledAt: now,
          proposedDate: null,
          proposedStartTime: null,
          proposedEndTime: null,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This booking changed. Refresh and review it before cancelling.',
        );
      }
      if (result.quote && existing.razorpayPaymentId) {
        await tx.cancellationSettlement.create({
          data: {
            appointmentId: existing.id,
            paymentId: existing.razorpayPaymentId,
            shopName: existing.shop.name,
            ownerId: existing.shop.ownerId,
            policyVersion: CANCELLATION_POLICY_VERSION,
            cancelledAt: now,
            ...result.quote,
          },
        });
      }
      return tx.appointment.findUniqueOrThrow({
        where: { id: existing.id },
        include: {
          shop: { select: { id: true, name: true } },
          staff: { select: { id: true, name: true } },
        },
      });
    });

    await this.notificationsService.create({
      userId: existing.shop.ownerId,
      title: 'Booking cancelled',
      body: `${appointment.customerName} cancelled their booking for ${appointment.serviceName} on ${formatDateOnly(appointment.date)}.${appointment.paymentStatus === AppointmentPaymentStatus.PAID ? ' The Razorpay advance was paid; a shop/admin must process the refund manually.' : ''}`,
      href: '/barber/appointments',
      appointmentId: appointment.id,
      push: true,
      channelId: 'booking-updates',
      data: { type: 'BOOKING_CANCELLED' },
    });

    return serializeCustomerAppointment(appointment);
  }
}
