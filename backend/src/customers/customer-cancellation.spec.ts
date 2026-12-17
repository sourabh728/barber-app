import {
  AppointmentPaymentStatus,
  AppointmentStatus,
} from '../../generated/prisma/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CustomerService } from './customer.service';
import { CANCELLATION_POLICY_VERSION } from './cancellation-policy';

describe('customer cancellation', () => {
  const expectedQuote = {
    expectedPenaltyPercent: 5,
    expectedAdvancePaise: 10000,
    expectedFeesPaise: 600,
    expectedRefundPaise: 9500,
  };
  const now = new Date('2026-12-17T03:30:00.000Z');
  const booking = {
    id: 'booking',
    customerId: 'customer',
    customerName: 'Customer',
    customerPhone: null,
    serviceName: 'Haircut',
    staffId: null,
    staff: null,
    priceInr: 200,
    status: AppointmentStatus.CONFIRMED,
    paymentStatus: AppointmentPaymentStatus.PAID,
    razorpayPaymentId: 'payment',
    paymentAmountPaise: 10600,
    paymentAdvancePaise: 10000,
    paymentPlatformFeePaise: 400,
    paymentGatewayFeePaise: 200,
    cancellationPolicyVersion: CANCELLATION_POLICY_VERSION,
    date: new Date('2026-12-17T00:00:00.000Z'),
    startTime: '12:00',
    endTime: '12:30',
    actualStartAt: null,
    arrivedAt: null,
    updatedAt: new Date('2026-12-17T03:00:00.000Z'),
    shop: { id: 'shop', name: 'Shop', ownerId: 'owner' },
  };

  function setup(overrides: object = {}, updatedCount = 1) {
    const existing = { ...booking, ...overrides };
    const updateMany = jest
      .fn<
        Promise<{ count: number }>,
        [{ where: { status: AppointmentStatus; updatedAt: Date } }]
      >()
      .mockResolvedValue({ count: updatedCount });
    const create = jest
      .fn<
        Promise<object>,
        [
          {
            data: {
              appointmentId: string;
              paymentId: string;
              refundPaise: number;
              barberPaise: number;
              platformPaise: number;
            };
          },
        ]
      >()
      .mockResolvedValue({});
    const tx = {
      appointment: {
        updateMany,
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          ...existing,
          status: AppointmentStatus.CANCELLED,
        }),
      },
      cancellationSettlement: { create },
    };
    const prisma = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'customer', phone: null }),
      },
      appointment: { findFirst: jest.fn().mockResolvedValue(existing) },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (value: typeof tx) => unknown) =>
          callback(tx),
        ),
    } as unknown as PrismaService;
    const notifications = {
      create: jest.fn().mockResolvedValue({}),
    } as unknown as NotificationsService;
    return {
      service: new CustomerService(prisma, notifications),
      updateMany,
      create,
    };
  }

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
  });
  afterEach(() => jest.useRealTimers());

  it('records the agreed refund and split atomically on cancellation', async () => {
    const { service, updateMany, create } = setup();
    expect(
      await service.getCancellationQuote('customer', 'booking'),
    ).toMatchObject({
      paid: true,
      quote: {
        penaltyPercent: 5,
        refundPaise: 9500,
        barberPaise: 250,
        platformPaise: 250,
      },
    });
    await service.cancelMyAppointment('customer', 'booking', expectedQuote);
    expect(updateMany.mock.calls[0]?.[0].where).toMatchObject({
      status: AppointmentStatus.CONFIRMED,
      updatedAt: booking.updatedAt,
    });
    expect(create.mock.calls[0]?.[0].data).toMatchObject({
      appointmentId: 'booking',
      paymentId: 'payment',
      refundPaise: 9500,
      barberPaise: 250,
      platformPaise: 250,
    });
  });

  it('requires a fresh confirmation if the penalty changes', async () => {
    const { service, updateMany } = setup();
    await expect(
      service.cancelMyAppointment('customer', 'booking', {
        ...expectedQuote,
        expectedPenaltyPercent: 7,
      }),
    ).rejects.toThrow('charges changed');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('requires a fresh confirmation if the amount changes at the same rate', async () => {
    const { service, updateMany } = setup();
    await expect(
      service.cancelMyAppointment('customer', 'booking', {
        ...expectedQuote,
        expectedRefundPaise: 9400,
      }),
    ).rejects.toThrow('charges changed');
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('does not create settlement if the booking changed concurrently', async () => {
    const { service, create } = setup({}, 0);
    await expect(
      service.cancelMyAppointment('customer', 'booking', expectedQuote),
    ).rejects.toThrow('booking changed');
    expect(create).not.toHaveBeenCalled();
  });

  it('allows unpaid requests to cancel without a settlement', async () => {
    const { service, create } = setup({
      paymentStatus: AppointmentPaymentStatus.PENDING,
      razorpayPaymentId: null,
    });
    await expect(
      service.cancelMyAppointment('customer', 'booking'),
    ).resolves.toMatchObject({ status: AppointmentStatus.CANCELLED });
    expect(create).not.toHaveBeenCalled();
  });

  it('does not impose the new penalty on an earlier booking', async () => {
    const { service, create } = setup({ cancellationPolicyVersion: null });
    expect(await service.getCancellationQuote('customer', 'booking')).toEqual({
      policyVersion: null,
      paid: true,
      quote: null,
    });
    await service.cancelMyAppointment('customer', 'booking');
    expect(create).not.toHaveBeenCalled();
  });

  it('exposes check-in time in customer booking details', async () => {
    const arrivedAt = new Date('2026-12-17T03:00:00Z');
    const { service } = setup({ arrivedAt });
    expect(await service.getMyAppointment('customer', 'booking')).toMatchObject(
      {
        arrivedAt: arrivedAt.toISOString(),
      },
    );
  });

  it('does not treat an unrecognized policy as a legacy booking', async () => {
    const { service, updateMany } = setup({
      cancellationPolicyVersion: 'future-version',
    });
    await expect(
      service.cancelMyAppointment('customer', 'booking'),
    ).rejects.toThrow('policy is unavailable');
    expect(updateMany).not.toHaveBeenCalled();
  });
  it('rejects cancellation after service has started', async () => {
    const { service, updateMany } = setup({ actualStartAt: now });
    await expect(
      service.getCancellationQuote('customer', 'booking'),
    ).rejects.toThrow('service has started');
    expect(updateMany).not.toHaveBeenCalled();
  });
});
