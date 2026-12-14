import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AppointmentPaymentStatus,
  AppointmentStatus,
  PaymentMode,
} from '../../generated/prisma/enums';
import { createHmac, timingSafeEqual } from 'node:crypto';

import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { VerifyAppointmentPaymentDto } from './dto/verify-appointment-payment.dto';
import {
  ADVANCE_PERCENT,
  computePaymentBreakdown,
  PaymentBreakdown,
  PLATFORM_FEE_PERCENT,
} from './payment-breakdown';

type RazorpayOrderResponse = {
  id: string;
  amount: number;
  currency: string;
};

export function isValidRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  secret: string,
) {
  if (!/^[a-fA-F0-9]{64}$/.test(signature)) {
    return false;
  }

  const expected = createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest();
  const received = Buffer.from(signature, 'hex');
  return (
    received.length === expected.length && timingSafeEqual(expected, received)
  );
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private getCredentials() {
    const keyId = this.configService.get<string>('RAZORPAY_KEY_ID')?.trim();
    const keySecret = this.configService
      .get<string>('RAZORPAY_KEY_SECRET')
      ?.trim();

    if (!keyId || !keySecret) {
      throw new ServiceUnavailableException(
        'Online payments are not configured. Please contact support.',
      );
    }

    return { keyId, keySecret };
  }

  private assertOnlinePaymentEnabled(mode: PaymentMode) {
    if (mode === PaymentMode.PAY_AT_SHOP) {
      throw new BadRequestException(
        'Online payment is not required for this booking',
      );
    }
  }

  private breakdownForPrice(priceInr: number): PaymentBreakdown {
    try {
      return computePaymentBreakdown(priceInr);
    } catch {
      throw new BadRequestException('The booking amount is invalid');
    }
  }

  private storedBreakdown(appointment: {
    priceInr: number;
    paymentAmountPaise: number | null;
    paymentAdvancePaise: number | null;
    paymentPlatformFeePaise: number | null;
    paymentGatewayFeePaise: number | null;
  }): PaymentBreakdown | null {
    const {
      paymentAmountPaise: payablePaise,
      paymentAdvancePaise: advancePaise,
      paymentPlatformFeePaise: platformFeePaise,
      paymentGatewayFeePaise: gatewayFeePaise,
    } = appointment;
    if (
      payablePaise == null ||
      advancePaise == null ||
      platformFeePaise == null ||
      gatewayFeePaise == null
    ) {
      return null;
    }

    const totalPaise = appointment.priceInr * 100;
    return {
      totalPaise,
      advancePercent: advancePaise >= totalPaise ? 100 : ADVANCE_PERCENT,
      advancePaise,
      platformFeePaise,
      gatewayFeePaise,
      payablePaise,
      balanceAtShopPaise: Math.max(0, totalPaise - advancePaise),
    };
  }

  private async createRazorpayOrder(
    keyId: string,
    keySecret: string,
    amountPaise: number,
    appointmentId: string,
  ): Promise<RazorpayOrderResponse> {
    let response: Response;
    try {
      response = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: appointmentId,
          notes: { appointmentId },
        }),
      });
    } catch (error) {
      this.logger.error(
        'Could not reach Razorpay while creating an order',
        error,
      );
      throw new BadGatewayException(
        'Could not start online payment. Please try again.',
      );
    }

    const result: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      typeof result !== 'object' ||
      result === null ||
      !('id' in result) ||
      typeof result.id !== 'string' ||
      !('amount' in result) ||
      typeof result.amount !== 'number' ||
      result.amount !== amountPaise ||
      !('currency' in result) ||
      typeof result.currency !== 'string' ||
      result.currency !== 'INR'
    ) {
      this.logger.error(
        `Razorpay order creation failed with HTTP ${response.status}`,
      );
      throw new BadGatewayException(
        'Could not start online payment. Please try again.',
      );
    }

    return {
      id: result.id,
      amount: result.amount,
      currency: result.currency,
    };
  }

  private orderCheckoutOptions(
    appointment: {
      razorpayOrderId: string | null;
      paymentAmountPaise: number | null;
      paymentAdvancePaise: number | null;
      paymentPlatformFeePaise: number | null;
      paymentGatewayFeePaise: number | null;
      priceInr: number;
      serviceName: string;
      customer: { name: string; email: string; phone: string | null } | null;
    },
    keyId: string,
  ) {
    if (!appointment.razorpayOrderId || !appointment.paymentAmountPaise) {
      throw new ConflictException('Could not prepare this booking payment');
    }

    return {
      keyId,
      orderId: appointment.razorpayOrderId,
      amount: appointment.paymentAmountPaise,
      currency: 'INR',
      description: appointment.serviceName,
      breakdown: this.storedBreakdown(appointment),
      prefill: {
        ...(appointment.customer?.name
          ? { name: appointment.customer.name }
          : {}),
        ...(appointment.customer?.email
          ? { email: appointment.customer.email }
          : {}),
        ...(appointment.customer?.phone
          ? { contact: appointment.customer.phone }
          : {}),
      },
    };
  }

  async createAppointmentOrder(userId: string, appointmentId: string) {
    const { keyId, keySecret } = this.getCredentials();
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, customerId: userId },
      include: {
        customer: { select: { name: true, email: true, phone: true } },
      },
    });

    if (!appointment) {
      throw new NotFoundException('Booking not found');
    }
    if (appointment.status !== AppointmentStatus.CONFIRMED) {
      throw new BadRequestException(
        'Online payment is available after the shop approves your booking',
      );
    }
    if (appointment.paymentStatus === AppointmentPaymentStatus.PAID) {
      throw new ConflictException('This booking has already been paid');
    }
    if (appointment.razorpayPaymentId) {
      throw new ConflictException(
        'Your payment is being confirmed. Do not pay again; check the booking status shortly.',
      );
    }
    if (appointment.razorpayOrderId && appointment.paymentAmountPaise) {
      return this.orderCheckoutOptions(appointment, keyId);
    }

    const settings = await this.prisma.appSettings.findUnique({
      where: { id: 'default' },
      select: { paymentMode: true },
    });
    if (!settings) {
      throw new ServiceUnavailableException(
        'Online payment settings are unavailable',
      );
    }

    this.assertOnlinePaymentEnabled(settings.paymentMode);
    const breakdown = this.breakdownForPrice(appointment.priceInr);

    const razorpayOrder = await this.createRazorpayOrder(
      keyId,
      keySecret,
      breakdown.payablePaise,
      appointment.id,
    );

    await this.prisma.appointment.updateMany({
      where: {
        id: appointment.id,
        customerId: userId,
        status: AppointmentStatus.CONFIRMED,
        paymentStatus: { not: AppointmentPaymentStatus.PAID },
        razorpayOrderId: null,
      },
      data: {
        paymentStatus: AppointmentPaymentStatus.PENDING,
        razorpayOrderId: razorpayOrder.id,
        paymentAmountPaise: razorpayOrder.amount,
        paymentAdvancePaise: breakdown.advancePaise,
        paymentPlatformFeePaise: breakdown.platformFeePaise,
        paymentGatewayFeePaise: breakdown.gatewayFeePaise,
      },
    });

    const latest = await this.prisma.appointment.findFirst({
      where: { id: appointment.id, customerId: userId },
      include: {
        customer: { select: { name: true, email: true, phone: true } },
      },
    });
    if (!latest || latest.paymentStatus === AppointmentPaymentStatus.PAID) {
      throw new ConflictException('This booking is no longer payable');
    }

    return this.orderCheckoutOptions(latest, keyId);
  }

  async getAppointmentPaymentQuote(userId: string, appointmentId: string) {
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, customerId: userId },
      select: {
        priceInr: true,
        paymentStatus: true,
        paymentAmountPaise: true,
        paymentAdvancePaise: true,
        paymentPlatformFeePaise: true,
        paymentGatewayFeePaise: true,
      },
    });
    if (!appointment) {
      throw new NotFoundException('Booking not found');
    }

    const settings = await this.prisma.appSettings.findUnique({
      where: { id: 'default' },
      select: { paymentMode: true },
    });
    if (!settings) {
      throw new ServiceUnavailableException(
        'Online payment settings are unavailable',
      );
    }
    this.assertOnlinePaymentEnabled(settings.paymentMode);

    return {
      paymentStatus: appointment.paymentStatus,
      breakdown:
        this.storedBreakdown(appointment) ??
        this.breakdownForPrice(appointment.priceInr),
    };
  }

  async verifyAppointmentPayment(
    userId: string,
    appointmentId: string,
    dto: VerifyAppointmentPaymentDto,
  ) {
    const { keySecret } = this.getCredentials();
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, customerId: userId },
      select: {
        id: true,
        status: true,
        paymentStatus: true,
        razorpayOrderId: true,
        razorpayPaymentId: true,
      },
    });

    if (!appointment) {
      throw new NotFoundException('Booking not found');
    }
    if (
      appointment.paymentStatus === AppointmentPaymentStatus.PAID &&
      appointment.razorpayPaymentId === dto.razorpay_payment_id
    ) {
      return { paymentStatus: AppointmentPaymentStatus.PAID };
    }
    if (
      (appointment.status !== AppointmentStatus.CONFIRMED &&
        appointment.status !== AppointmentStatus.CANCELLED) ||
      appointment.paymentStatus !== AppointmentPaymentStatus.PENDING ||
      appointment.razorpayOrderId !== dto.razorpay_order_id
    ) {
      throw new BadRequestException(
        'This payment does not match an active booking order',
      );
    }
    if (
      !isValidRazorpaySignature(
        appointment.razorpayOrderId,
        dto.razorpay_payment_id,
        dto.razorpay_signature,
        keySecret,
      )
    ) {
      throw new BadRequestException('Razorpay payment signature is invalid');
    }

    const reserved = await this.prisma.appointment.updateMany({
      where: {
        id: appointment.id,
        customerId: userId,
        paymentStatus: AppointmentPaymentStatus.PENDING,
        razorpayOrderId: appointment.razorpayOrderId,
        OR: [
          { razorpayPaymentId: null },
          { razorpayPaymentId: dto.razorpay_payment_id },
        ],
      },
      data: {
        razorpayPaymentId: dto.razorpay_payment_id,
      },
    });

    if (reserved.count === 0) {
      const latest = await this.prisma.appointment.findUnique({
        where: { id: appointment.id },
        select: {
          paymentStatus: true,
          razorpayPaymentId: true,
          status: true,
        },
      });
      if (
        latest?.paymentStatus === AppointmentPaymentStatus.PAID &&
        latest.razorpayPaymentId === dto.razorpay_payment_id
      ) {
        return { paymentStatus: AppointmentPaymentStatus.PAID };
      }
      throw new ConflictException('This booking payment has already changed');
    }

    const status = await this.refreshAppointmentPayment(userId, appointmentId);
    if (status.paymentStatus !== AppointmentPaymentStatus.PAID) {
      throw new ConflictException(
        'Your payment is being confirmed. Do not pay again; check the booking status shortly.',
      );
    }
    return { paymentStatus: AppointmentPaymentStatus.PAID };
  }

  private async fetchCapturedPayment(
    paymentId: string,
    orderId: string,
    amount: number,
  ) {
    const { keyId, keySecret } = this.getCredentials();
    let response: Response;
    try {
      response = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
        {
          signal: AbortSignal.timeout(15_000),
          headers: {
            Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
          },
        },
      );
    } catch (error) {
      this.logger.error('Could not check Razorpay payment status', error);
      throw new BadGatewayException(
        'Could not confirm payment status. Please check again shortly.',
      );
    }
    const payment: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      typeof payment !== 'object' ||
      payment === null ||
      !('id' in payment) ||
      payment.id !== paymentId ||
      !('order_id' in payment) ||
      payment.order_id !== orderId ||
      !('amount' in payment) ||
      payment.amount !== amount ||
      !('currency' in payment) ||
      payment.currency !== 'INR' ||
      !('status' in payment) ||
      typeof payment.status !== 'string' ||
      !('amount_refunded' in payment) ||
      payment.amount_refunded !== 0
    ) {
      this.logger.error(
        `Razorpay payment status check failed with HTTP ${response.status}`,
      );
      throw new BadGatewayException(
        'Could not confirm payment status. Please contact support.',
      );
    }
    if (payment.status === 'authorized' || payment.status === 'created')
      return false;
    if (payment.status !== 'captured') {
      throw new ConflictException(
        'This payment is not captured. Please contact support before retrying.',
      );
    }
    return true;
  }

  private async recordCapturedPayment(
    appointmentId: string,
    orderId: string,
    paymentId: string,
    amount: number,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.appointment.updateMany({
        where: {
          id: appointmentId,
          razorpayOrderId: orderId,
          paymentAmountPaise: amount,
          paymentStatus: AppointmentPaymentStatus.PENDING,
          OR: [{ razorpayPaymentId: null }, { razorpayPaymentId: paymentId }],
        },
        data: {
          paymentStatus: AppointmentPaymentStatus.PAID,
          razorpayPaymentId: paymentId,
        },
      });
      if (updated.count !== 1) {
        const existing = await tx.appointment.findUnique({
          where: { id: appointmentId },
          select: { paymentStatus: true, razorpayPaymentId: true },
        });
        if (
          existing?.paymentStatus === AppointmentPaymentStatus.PAID &&
          existing.razorpayPaymentId === paymentId
        ) {
          return null;
        }
        throw new ConflictException(
          'This booking payment has already changed. Please contact support.',
        );
      }
      const appointment = await tx.appointment.findUniqueOrThrow({
        where: { id: appointmentId },
        select: {
          status: true,
          customerName: true,
          serviceName: true,
          paymentAdvancePaise: true,
          paymentPlatformFeePaise: true,
          shop: { select: { ownerId: true, name: true } },
        },
      });
      const cancelled =
        appointment.status === AppointmentStatus.CANCELLED ||
        appointment.status === AppointmentStatus.REJECTED;
      const advance = appointment.paymentAdvancePaise;
      // The order snapshots a fee based on the original service price.
      const originalTotal =
        appointment.paymentPlatformFeePaise === null ||
        PLATFORM_FEE_PERCENT <= 0
          ? null
          : (appointment.paymentPlatformFeePaise * 100) / PLATFORM_FEE_PERCENT;
      const portion =
        advance === null || !originalTotal
          ? 'the online advance'
          : `${Math.round((advance * 100) / originalTotal)}% of the service price`;
      const title = cancelled
        ? 'Payment received after cancellation'
        : 'Customer payment received';
      const body = cancelled
        ? `A payment for ${appointment.shop.name} was captured after the booking was cancelled. A shop/admin must process the refund manually.`
        : `${appointment.customerName} paid ${portion} online for ${appointment.serviceName}.`;
      const notice = {
        userId: appointment.shop.ownerId,
        title,
        body,
        href: '/barber/appointments',
        appointmentId,
      };
      await tx.notification.create({ data: notice });
      return notice;
    });

    if (result) {
      void this.notificationsService
        .sendPushToUser(result.userId, {
          title: 'Booking update',
          body: 'Open the app to see a booking update.',
          href: result.href,
          appointmentId: result.appointmentId,
          channelId: 'booking-updates',
          data: { type: 'BOOKING_UPDATE' },
        })
        .catch((error: unknown) => {
          this.logger.error('Could not send payment notification', error);
        });
    }
  }

  async refreshAppointmentPayment(userId: string, appointmentId: string) {
    const appointment = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, customerId: userId },
      select: {
        id: true,
        paymentStatus: true,
        razorpayOrderId: true,
        razorpayPaymentId: true,
        paymentAmountPaise: true,
      },
    });
    if (!appointment) throw new NotFoundException('Booking not found');
    if (appointment.paymentStatus === AppointmentPaymentStatus.PAID) {
      return { paymentStatus: AppointmentPaymentStatus.PAID };
    }
    if (
      !appointment.razorpayOrderId ||
      !appointment.razorpayPaymentId ||
      !appointment.paymentAmountPaise
    ) {
      throw new ConflictException(
        'There is no payment awaiting confirmation for this booking.',
      );
    }
    const captured = await this.fetchCapturedPayment(
      appointment.razorpayPaymentId,
      appointment.razorpayOrderId,
      appointment.paymentAmountPaise,
    );
    if (!captured) return { paymentStatus: AppointmentPaymentStatus.PENDING };
    await this.recordCapturedPayment(
      appointment.id,
      appointment.razorpayOrderId,
      appointment.razorpayPaymentId,
      appointment.paymentAmountPaise,
    );
    return { paymentStatus: AppointmentPaymentStatus.PAID };
  }

  async handleCapturedWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    body: unknown,
  ) {
    const secret = this.configService
      .get<string>('RAZORPAY_WEBHOOK_SECRET')
      ?.trim();
    if (!secret)
      throw new ServiceUnavailableException(
        'Razorpay webhook is not configured.',
      );
    if (!rawBody || !signature || !/^[a-fA-F0-9]{64}$/.test(signature)) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
    const expected = createHmac('sha256', secret).update(rawBody).digest();
    const received = Buffer.from(signature, 'hex');
    if (
      received.length !== expected.length ||
      !timingSafeEqual(expected, received)
    ) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
    if (typeof body !== 'object' || body === null || !('event' in body)) {
      throw new BadRequestException('Invalid webhook payload.');
    }
    if (body.event !== 'payment.captured') return;
    if (
      !('payload' in body) ||
      typeof body.payload !== 'object' ||
      body.payload === null ||
      !('payment' in body.payload) ||
      typeof body.payload.payment !== 'object' ||
      body.payload.payment === null ||
      !('entity' in body.payload.payment) ||
      typeof body.payload.payment.entity !== 'object' ||
      body.payload.payment.entity === null
    ) {
      throw new BadRequestException('Invalid payment webhook payload.');
    }
    const payment = body.payload.payment.entity;
    if (
      !('id' in payment) ||
      typeof payment.id !== 'string' ||
      !/^pay_[A-Za-z0-9]+$/.test(payment.id) ||
      !('order_id' in payment) ||
      typeof payment.order_id !== 'string' ||
      !/^order_[A-Za-z0-9]+$/.test(payment.order_id) ||
      !('amount' in payment) ||
      typeof payment.amount !== 'number' ||
      !Number.isSafeInteger(payment.amount) ||
      !('currency' in payment) ||
      payment.currency !== 'INR' ||
      !('status' in payment) ||
      payment.status !== 'captured'
    ) {
      throw new BadRequestException('Invalid captured payment details.');
    }
    const appointment = await this.prisma.appointment.findUnique({
      where: { razorpayOrderId: payment.order_id },
      select: { id: true, paymentAmountPaise: true },
    });
    if (!appointment) {
      this.logger.warn('Received a captured payment for an unknown order.');
      return;
    }
    if (appointment.paymentAmountPaise !== payment.amount) {
      throw new ConflictException(
        'The captured payment amount does not match the booking.',
      );
    }
    if (
      !(await this.fetchCapturedPayment(
        payment.id,
        payment.order_id,
        payment.amount,
      ))
    ) {
      throw new ConflictException('Razorpay has not yet confirmed capture.');
    }
    await this.recordCapturedPayment(
      appointment.id,
      payment.order_id,
      payment.id,
      payment.amount,
    );
  }
}
