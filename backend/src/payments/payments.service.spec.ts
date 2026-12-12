import { ConfigService } from '@nestjs/config';
import {
  AppointmentPaymentStatus,
  AppointmentStatus,
  PaymentMode,
} from '../../generated/prisma/enums';
import { createHmac } from 'node:crypto';

import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService, isValidRazorpaySignature } from './payments.service';

jest.mock('@nestjs/config', () => ({
  ConfigService: class ConfigService {},
}));

describe('PaymentsService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('creates a server-priced Razorpay order with the advance and fees', async () => {
    const updateMany = jest
      .fn<Promise<{ count: number }>, [unknown]>()
      .mockResolvedValue({ count: 1 });
    const appointment = {
      id: 'appointment-1',
      customerId: 'customer-1',
      status: AppointmentStatus.CONFIRMED,
      paymentStatus: AppointmentPaymentStatus.NOT_REQUIRED,
      razorpayOrderId: null,
      paymentAmountPaise: null,
      paymentAdvancePaise: null,
      paymentPlatformFeePaise: null,
      paymentGatewayFeePaise: null,
      serviceName: 'Haircut',
      priceInr: 120,
      customer: {
        name: 'Customer',
        email: 'customer@example.com',
        phone: '9999999999',
      },
    };
    const prisma = {
      appointment: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(appointment)
          .mockResolvedValueOnce({
            ...appointment,
            paymentStatus: AppointmentPaymentStatus.PENDING,
            razorpayOrderId: 'order_test123',
            paymentAmountPaise: 6387,
            paymentAdvancePaise: 6000,
            paymentPlatformFeePaise: 240,
            paymentGatewayFeePaise: 147,
          }),
        updateMany,
      },
      appSettings: {
        findUnique: jest.fn().mockResolvedValue({
          paymentMode: PaymentMode.ONLINE_FEE_REST_AT_SHOP,
        }),
      },
    } as unknown as PrismaService;
    const config = {
      get: (name: string) =>
        name === 'RAZORPAY_KEY_ID'
          ? 'rzp_test_key'
          : name === 'RAZORPAY_KEY_SECRET'
            ? 'server-only-secret'
            : undefined,
    } as ConfigService;
    const notifications = {
      create: jest.fn(),
    } as unknown as NotificationsService;
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'order_test123',
          amount: 6387,
          currency: 'INR',
        }),
        { status: 200 },
      ),
    );
    const service = new PaymentsService(prisma, config, notifications);

    await expect(
      service.createAppointmentOrder('customer-1', 'appointment-1'),
    ).resolves.toMatchObject({
      keyId: 'rzp_test_key',
      orderId: 'order_test123',
      amount: 6387,
      currency: 'INR',
      breakdown: {
        advancePercent: 50,
        advancePaise: 6000,
        platformFeePaise: 240,
        gatewayFeePaise: 147,
        payablePaise: 6387,
        balanceAtShopPaise: 6000,
      },
    });

    const body = fetchSpy.mock.calls[0]?.[1]?.body;
    if (typeof body !== 'string') {
      throw new Error('Razorpay order request did not contain JSON');
    }
    const requestBody = JSON.parse(body) as {
      amount: number;
      currency: string;
    };
    expect(requestBody).toMatchObject({ amount: 6387, currency: 'INR' });
    const updateData = updateMany.mock.calls[0]?.[0] as {
      data: {
        paymentStatus: AppointmentPaymentStatus;
        paymentAmountPaise: number;
      };
    };
    expect(updateData.data).toMatchObject({
      paymentStatus: AppointmentPaymentStatus.PENDING,
      paymentAmountPaise: 6387,
      paymentAdvancePaise: 6000,
      paymentPlatformFeePaise: 240,
      paymentGatewayFeePaise: 147,
    });
  });

  it('validates payment signatures against the server order id and secret', () => {
    const signature = createHmac('sha256', 'server-only-secret')
      .update('order_test123|pay_test123')
      .digest('hex');

    expect(
      isValidRazorpaySignature(
        'order_test123',
        'pay_test123',
        signature,
        'server-only-secret',
      ),
    ).toBe(true);
    expect(
      isValidRazorpaySignature(
        'order_other',
        'pay_test123',
        signature,
        'server-only-secret',
      ),
    ).toBe(false);
  });

  it('does not mark an appointment paid for an invalid signature', async () => {
    const updateMany = jest.fn();
    const prisma = {
      appointment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'appointment-1',
          status: AppointmentStatus.CONFIRMED,
          paymentStatus: AppointmentPaymentStatus.PENDING,
          razorpayOrderId: 'order_test123',
          razorpayPaymentId: null,
          shop: { ownerId: 'shop-owner', name: 'Trimshim' },
        }),
        updateMany,
      },
    } as unknown as PrismaService;
    const config = {
      get: (name: string) =>
        name === 'RAZORPAY_KEY_ID'
          ? 'rzp_test_key'
          : name === 'RAZORPAY_KEY_SECRET'
            ? 'server-only-secret'
            : undefined,
    } as ConfigService;
    const notifications = {
      create: jest.fn(),
    } as unknown as NotificationsService;
    const service = new PaymentsService(prisma, config, notifications);

    await expect(
      service.verifyAppointmentPayment('customer-1', 'appointment-1', {
        razorpay_order_id: 'order_test123',
        razorpay_payment_id: 'pay_test123',
        razorpay_signature: '0'.repeat(64),
      }),
    ).rejects.toThrow('Razorpay payment signature is invalid');
    expect(updateMany).not.toHaveBeenCalled();
  });
});
