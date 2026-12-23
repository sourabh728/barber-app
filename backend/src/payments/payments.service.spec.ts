import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import {
  AppointmentPaymentStatus,
  AppointmentStatus,
  PaymentMode,
} from '../../generated/prisma/enums';
import { createHmac } from 'node:crypto';

import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentsService, isValidRazorpaySignature } from './payments.service';
import { RazorpayWebhookController } from './razorpay-webhook.controller';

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

  function paymentHarness(options?: {
    status?: AppointmentStatus;
    advance?: number;
    fee?: number;
    cancelledByCustomer?: boolean;
  }) {
    const state = {
      id: 'appointment-1',
      status: options?.status ?? AppointmentStatus.CONFIRMED,
      paymentStatus:
        AppointmentPaymentStatus.PENDING as AppointmentPaymentStatus,
      razorpayOrderId: 'order_test123',
      razorpayPaymentId: null as string | null,
      paymentConfirmedAt: null as Date | null,
      paymentAmountPaise: 5323,
      customerName: 'Customer',
      serviceName: 'Haircut',
      paymentAdvancePaise: options?.advance ?? 5000,
      paymentPlatformFeePaise: options?.fee ?? 200,
      paymentGatewayFeePaise: 123,
      cancelReason: options?.cancelledByCustomer
        ? 'Cancelled by customer'
        : null,
      cancellationPolicyVersion: options?.cancelledByCustomer
        ? '2026-12-17'
        : null,
      customerCancelledAt: options?.cancelledByCustomer
        ? new Date('2026-12-17T03:30:00Z')
        : null,
      shop: { ownerId: 'shop-owner', name: 'Shop' },
    };
    const notificationCreate = jest
      .fn<
        Promise<object>,
        [{ data: { userId: string; body: string; appointmentId: string } }]
      >()
      .mockResolvedValue({});
    const tx = {
      cancellationSettlement: {
        create: jest
          .fn<
            Promise<object>,
            [
              {
                data: {
                  refundPaise: number;
                  penaltyPercent: number;
                  barberPaise: number;
                  platformPaise: number;
                };
              },
            ]
          >()
          .mockResolvedValue({}),
      },
      appointment: {
        updateMany: jest
          .fn()
          .mockImplementation(({ data }: { data: { paymentConfirmedAt: Date } }) => {
            if (state.paymentStatus === AppointmentPaymentStatus.PAID) {
              return { count: 0 };
            }
            state.paymentStatus = AppointmentPaymentStatus.PAID;
            state.razorpayPaymentId = 'pay_test123';
            state.paymentConfirmedAt = data.paymentConfirmedAt;
            return { count: 1 };
          }),
        findUnique: jest.fn().mockImplementation(() => ({ ...state })),
        findUniqueOrThrow: jest.fn().mockImplementation(() => ({ ...state })),
      },
      notification: { create: notificationCreate },
    };
    const prisma = {
      appointment: {
        findFirst: jest.fn().mockImplementation(() => ({ ...state })),
        findUnique: jest.fn().mockImplementation(() => ({ ...state })),
        updateMany: jest.fn().mockImplementation(() => {
          if (state.paymentStatus === AppointmentPaymentStatus.PAID)
            return { count: 0 };
          state.razorpayPaymentId = 'pay_test123';
          return { count: 1 };
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (transaction: typeof tx) => unknown) =>
          callback(tx),
        ),
    } as unknown as PrismaService;
    const config = {
      get: (name: string) =>
        ({
          RAZORPAY_KEY_ID: 'rzp_test_key',
          RAZORPAY_KEY_SECRET: 'server-only-secret',
          RAZORPAY_WEBHOOK_SECRET: 'webhook-secret',
        })[name],
    } as ConfigService;
    const sendPushToUser = jest.fn().mockResolvedValue({ sent: true });
    const notifications = { sendPushToUser } as unknown as NotificationsService;
    return {
      state,
      notificationCreate,
      sendPushToUser,
      cancellationSettlement: tx.cancellationSettlement.create,
      service: new PaymentsService(prisma, config, notifications),
    };
  }

  function mockPayment(status: string) {
    return jest.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'pay_test123',
            order_id: 'order_test123',
            amount: 5323,
            amount_refunded: 0,
            currency: 'INR',
            status,
          }),
          { status: 200 },
        ),
      ),
    );
  }

  const paymentDto = {
    razorpay_order_id: 'order_test123',
    razorpay_payment_id: 'pay_test123',
    razorpay_signature: createHmac('sha256', 'server-only-secret')
      .update('order_test123|pay_test123')
      .digest('hex'),
  };

  it('waits for capture, then records and notifies the barber only once', async () => {
    const { state, service, notificationCreate, sendPushToUser } =
      paymentHarness();
    const fetchSpy = mockPayment('authorized');
    await expect(
      service.verifyAppointmentPayment(
        'customer-1',
        'appointment-1',
        paymentDto,
      ),
    ).rejects.toThrow('payment is being confirmed');
    expect(state.paymentStatus).toBe(AppointmentPaymentStatus.PENDING);
    expect(state.razorpayPaymentId).toBe('pay_test123');
    expect(notificationCreate).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'pay_test123',
          order_id: 'order_test123',
          amount: 5323,
          amount_refunded: 0,
          currency: 'INR',
          status: 'captured',
        }),
        { status: 200 },
      ),
    );
    await expect(
      service.refreshAppointmentPayment('customer-1', 'appointment-1'),
    ).resolves.toEqual({ paymentStatus: AppointmentPaymentStatus.PAID });
    expect(state.paymentConfirmedAt).toBeInstanceOf(Date);
    const confirmedAt = state.paymentConfirmedAt;
    expect(notificationCreate).toHaveBeenCalledTimes(1);
    expect(notificationCreate.mock.calls[0]?.[0].data).toMatchObject({
      userId: 'shop-owner',
      body: 'Customer paid 50% of the service price online for Haircut.',
      appointmentId: 'appointment-1',
    });
    expect(sendPushToUser).toHaveBeenCalledTimes(1);
    await service.verifyAppointmentPayment(
      'customer-1',
      'appointment-1',
      paymentDto,
    );
    expect(notificationCreate).toHaveBeenCalledTimes(1);
    expect(state.paymentConfirmedAt).toBe(confirmedAt);
  });

  it('authenticates and deduplicates captured webhooks even before checkout returns', async () => {
    const { service, state, notificationCreate } = paymentHarness({
      advance: 10000,
    });

    mockPayment('captured');
    const body = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test123',
            order_id: 'order_test123',
            amount: 5323,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    };
    const raw = Buffer.from(JSON.stringify(body));
    const signature = createHmac('sha256', 'webhook-secret')
      .update(raw)
      .digest('hex');
    await expect(
      service.handleCapturedWebhook(raw, '0'.repeat(64), body),
    ).rejects.toThrow('Invalid webhook signature');
    expect(notificationCreate).not.toHaveBeenCalled();
    await service.handleCapturedWebhook(raw, signature, body);
    await service.handleCapturedWebhook(raw, signature, body);
    expect(state.paymentStatus).toBe(AppointmentPaymentStatus.PAID);
    expect(notificationCreate).toHaveBeenCalledTimes(1);
    expect(notificationCreate.mock.calls[0]?.[0].data.body).toContain(
      '100% of the service price',
    );
  });

  it('accepts a signed webhook using the raw HTTP request body', async () => {
    const { service, notificationCreate } = paymentHarness();
    mockPayment('captured');
    const moduleRef = await Test.createTestingModule({
      controllers: [RazorpayWebhookController],
      providers: [{ provide: PaymentsService, useValue: service }],
    }).compile();
    const app = moduleRef.createNestApplication({ rawBody: true });
    await app.init();
    try {
      const body = JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_test123',
              order_id: 'order_test123',
              amount: 5323,
              currency: 'INR',
              status: 'captured',
            },
          },
        },
      });
      const signature = createHmac('sha256', 'webhook-secret')
        .update(body)
        .digest('hex');
      const server = app.getHttpServer() as App;
      await request(server)
        .post('/webhooks/razorpay')
        .set('content-type', 'application/json')
        .set('x-razorpay-signature', '0'.repeat(64))
        .send(body)
        .expect(401);
      await request(server)
        .post('/webhooks/razorpay')
        .set('content-type', 'application/json')
        .set('x-razorpay-signature', signature)
        .send(body)
        .expect(200);
      expect(notificationCreate).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('alerts about manual refund when capture follows cancellation', async () => {
    const { service, state, notificationCreate } = paymentHarness({
      status: AppointmentStatus.CANCELLED,
    });

    mockPayment('captured');
    state.razorpayPaymentId = 'pay_test123';
    await service.refreshAppointmentPayment('customer-1', 'appointment-1');
    expect(notificationCreate.mock.calls[0]?.[0].data.body).toContain(
      'refund manually',
    );
  });

  it('queues the entire late-captured payment for refund without a penalty', async () => {
    const { service, state, cancellationSettlement } = paymentHarness({
      status: AppointmentStatus.CANCELLED,
      cancelledByCustomer: true,
    });
    mockPayment('captured');
    state.razorpayPaymentId = 'pay_test123';
    await service.refreshAppointmentPayment('customer-1', 'appointment-1');
    expect(cancellationSettlement.mock.calls[0]?.[0].data).toMatchObject({
      refundPaise: 5323,
      penaltyPercent: 0,
      barberPaise: 0,
      platformPaise: 0,
    });
  });

  it('does not record a refunded or mismatched payment as successful', async () => {
    const { service, state, notificationCreate } = paymentHarness();
    state.razorpayPaymentId = 'pay_test123';
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'pay_test123',
          order_id: 'order_test123',
          amount: 5323,
          amount_refunded: 100,
          currency: 'INR',
          status: 'captured',
        }),
        { status: 200 },
      ),
    );
    await expect(
      service.refreshAppointmentPayment('customer-1', 'appointment-1'),
    ).rejects.toThrow('Could not confirm payment status');
    expect(state.paymentStatus).toBe(AppointmentPaymentStatus.PENDING);
    expect(notificationCreate).not.toHaveBeenCalled();
  });

  it('rejects a signed webhook whose amount differs from the booking', async () => {
    const { service, state, notificationCreate } = paymentHarness();
    const body = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test123',
            order_id: 'order_test123',
            amount: 1,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    };
    const raw = Buffer.from(JSON.stringify(body));
    const signature = createHmac('sha256', 'webhook-secret')
      .update(raw)
      .digest('hex');
    await expect(
      service.handleCapturedWebhook(raw, signature, body),
    ).rejects.toThrow('amount does not match');
    expect(state.paymentStatus).toBe(AppointmentPaymentStatus.PENDING);
    expect(notificationCreate).not.toHaveBeenCalled();
  });
});
