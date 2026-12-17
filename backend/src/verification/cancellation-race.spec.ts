import {
  AppointmentPaymentStatus,
  AppointmentStatus,
  PaymentMode,
} from '../../generated/prisma/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildShopQrValue, issueServiceStartQr } from './qr-tokens';
import { VerificationService } from './verification.service';

describe('verification concurrent with cancellation', () => {
  it('does not check in a booking cancelled after the initial read', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const createArrival = jest.fn();
    const tx = {
      appointment: { updateMany },
      appointmentArrival: { create: createArrival },
    };
    const prisma = {
      shop: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'shop', name: 'Shop', ownerId: 'owner' }),
      },
      appointment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'booking',
          arrivedAt: null,
          arrival: null,
          paymentStatus: AppointmentPaymentStatus.PAID,
        }),
      },
      appSettings: {
        findUnique: jest.fn().mockResolvedValue({
          paymentMode: PaymentMode.ONLINE_FEE_REST_AT_SHOP,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (value: typeof tx) => unknown) =>
          callback(tx),
        ),
    } as unknown as PrismaService;
    const service = new VerificationService(prisma, {} as NotificationsService);

    await expect(
      service.scanShopArrival('customer', buildShopQrValue('token')),
    ).rejects.toThrow('booking changed before check-in');
    expect(createArrival).not.toHaveBeenCalled();
  });

  it('does not start a service after its booking was cancelled', async () => {
    const qr = issueServiceStartQr('booking');
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const tx = { appointment: { updateMany } };
    const prisma = {
      shop: {
        findFirst: jest.fn().mockResolvedValue({ id: 'shop', name: 'Shop' }),
      },
      appointment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'booking',
          status: AppointmentStatus.CONFIRMED,
          arrivedAt: new Date(),
          actualStartAt: null,
          serviceStartQrConsumedAt: null,
          serviceStartQrJti: qr.jti,
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback: (value: typeof tx) => unknown) =>
          callback(tx),
        ),
    } as unknown as PrismaService;
    const service = new VerificationService(prisma, {} as NotificationsService);

    await expect(service.scanServiceStart('owner', qr.raw)).rejects.toThrow(
      'booking changed before service started',
    );
  });
});
