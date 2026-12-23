import { BadRequestException } from '@nestjs/common';
import { AppointmentPaymentStatus, AppointmentStatus, PaymentMode } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService, buildAlertSummary } from './admin.service';

describe('buildAlertSummary', () => {
  it('keeps the latest alert info and preserves a readable severity', () => {
    const summary = buildAlertSummary({
      id: 'alert-1',
      type: 'api_error',
      level: 'warning',
      source: 'customer',
      title: 'Booking failed',
      message: 'The booking request did not complete.',
      route: '/shop/abc',
      userId: 'user-123',
      createdAt: new Date('2026-01-01T12:00:00.000Z'),
      acknowledgedAt: null,
    });

    expect(summary).toMatchObject({
      id: 'alert-1',
      type: 'api_error',
      level: 'warning',
      source: 'customer',
      title: 'Booking failed',
      message: 'The booking request did not complete.',
      route: '/shop/abc',
      userId: 'user-123',
      active: true,
    });
  });
});

describe('shop payment history', () => {
  const shop = {
    id: 'shop-1',
    name: 'Shop',
    city: 'Pune',
    _count: { appointments: 2 },
  };
  const findShops = jest.fn();
  const findShop = jest.fn();
  const findBookings = jest.fn();
  const service = new AdminService({
    shop: { findMany: findShops, findUnique: findShop },
    appointment: { findMany: findBookings },
  } as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('booking report walk-in amounts', () => {
    it.each([
      [PaymentMode.ONLINE_FEE_REST_AT_SHOP, 10],
      [PaymentMode.PERCENTAGE_ONLINE_REST_AT_SHOP, 20],
    ])('excludes walk-ins from booking values and %s fees', async (mode, expectedFee) => {
      const shop = { id: 's1', name: 'Shop', city: 'Pune', state: 'MH' };
      const appointments = [
        { shopId: 's1', shop, status: AppointmentStatus.CONFIRMED, priceInr: 200, isWalkIn: false, bookingScore: null },
        { shopId: 's1', shop, status: AppointmentStatus.CONFIRMED, priceInr: 900, isWalkIn: true, bookingScore: null },
      ];
      const service = new AdminService({
        appSettings: {
          upsert: jest.fn().mockResolvedValue({}),
          findUniqueOrThrow: jest.fn().mockResolvedValue({ paymentMode: mode, bookingFeeInr: 10, updatedAt: new Date() }),
        },
        appointment: { findMany: jest.fn().mockResolvedValue(appointments) },
      } as unknown as PrismaService);
      const result = await service.getBookingsReport('2026-12-01', '2026-12-31');
      expect(result.totals).toMatchObject({
        bookings: 2,
        paymentTotalInr: 200,
        estimatedOnlineFeesInr: expectedFee,
        byStatus: { CONFIRMED: 2 },
      });
      expect(result.shops[0]).toMatchObject({ bookings: 2, paymentTotalInr: 200 });
    });
  });

  it('lists only shops with successful non-walk-in payments', async () => {
    findShops.mockResolvedValue([shop]);
    await expect(service.listPaymentHistoryShops()).resolves.toEqual([
      { id: 'shop-1', name: 'Shop', city: 'Pune', paymentCount: 2 },
    ]);
    const filter = {
      paymentStatus: AppointmentPaymentStatus.PAID,
      isWalkIn: false,
    };
    expect(findShops).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { appointments: { some: filter } },
        select: expect.objectContaining({
          _count: { select: { appointments: { where: filter } } },
        }),
      }),
    );
  });

  it('returns only paid non-walk-ins for the selected shop and limits each page', async () => {
    findShop.mockResolvedValue({ id: shop.id, name: shop.name });
    const bookings = Array.from({ length: 51 }, (_, i) => ({
      id: `booking-${i}`,
      paymentAdvancePaise: i === 0 ? null : 5000,
    }));
    findBookings.mockResolvedValue(bookings);
    const result = await service.getShopPaymentHistory(shop.id, 1);
    expect(result).toMatchObject({ page: 1, hasMore: true });
    expect(result.bookings).toHaveLength(50);
    expect(result.bookings[0].paymentAdvancePaise).toBeNull();
    expect(findBookings).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          shopId: shop.id,
          paymentStatus: AppointmentPaymentStatus.PAID,
          isWalkIn: false,
        },
        skip: 50,
        take: 51,
      }),
    );
  });

  it('rejects invalid pages', async () => {
    await expect(
      service.getShopPaymentHistory(shop.id, -1),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(findBookings).not.toHaveBeenCalled();
  });
});
