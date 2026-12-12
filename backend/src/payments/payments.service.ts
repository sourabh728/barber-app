import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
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
        shop: { select: { ownerId: true, name: true } },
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

    const updated = await this.prisma.appointment.updateMany({
      where: {
        id: appointment.id,
        customerId: userId,
        status: {
          in: [AppointmentStatus.CONFIRMED, AppointmentStatus.CANCELLED],
        },
        paymentStatus: AppointmentPaymentStatus.PENDING,
        razorpayOrderId: appointment.razorpayOrderId,
      },
      data: {
        paymentStatus: AppointmentPaymentStatus.PAID,
        razorpayPaymentId: dto.razorpay_payment_id,
      },
    });

    if (updated.count === 0) {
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

    if (appointment.status === AppointmentStatus.CANCELLED) {
      await this.notificationsService.create({
        userId: appointment.shop.ownerId,
        title: 'Razorpay payment received after cancellation',
        body: `A Razorpay advance for ${appointment.shop.name} was received after the booking was cancelled. A shop/admin must process the refund manually.`,
        appointmentId: appointment.id,
      });
    }

    return { paymentStatus: AppointmentPaymentStatus.PAID };
  }
}
