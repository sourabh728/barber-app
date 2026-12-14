import {
  BadRequestException,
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
      OR: [
        { customerId: user.id },
        { customerId: null, customerPhone: phone },
      ],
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
      orderBy: [
        { date: 'desc' },
        { startTime: 'desc' },
        { createdAt: 'desc' },
      ],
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
      totalPoints: roundPoints(pointsToNumber(pointsAgg._sum.bookingScore) ?? 0),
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

  /** Customer cancels their own booking (PENDING or CONFIRMED only). */
  async cancelMyAppointment(userId: string, appointmentId: string) {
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

    const appointment = await this.prisma.appointment.update({
      where: { id: existing.id },
      data: {
        status: AppointmentStatus.CANCELLED,
        customerId: existing.customerId ?? userId,
      },
      include: {
        shop: { select: { id: true, name: true } },
        staff: { select: { id: true, name: true } },
      },
    });

    await this.notificationsService.create({
      userId: existing.shop.ownerId,
      title: 'Booking cancelled',
      body: `${appointment.customerName} cancelled their booking for ${appointment.serviceName} on ${formatDateOnly(appointment.date)}.${appointment.paymentStatus === AppointmentPaymentStatus.PAID ? ' The Razorpay advance was paid; a shop/admin must process the refund manually.' : ''}`,
      href: '/barber/appointments',
      appointmentId: appointment.id,
    });

    return serializeCustomerAppointment(appointment);
  }
}
