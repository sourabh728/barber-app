import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { AppointmentPaymentStatus, AppointmentStatus, PaymentMode } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AdminService, buildAlertSummary } from './admin.service';

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));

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
  const findTransfers = jest.fn();
  const config = { get: jest.fn() };
  const service = new AdminService({
    shop: { findMany: findShops, findUnique: findShop },
    appointment: { findMany: findBookings },
    routeTransferItem: { findMany: findTransfers },
  } as unknown as PrismaService, config as unknown as ConfigService);

  beforeEach(() => {
    jest.resetAllMocks();
    findTransfers.mockResolvedValue([]);
    config.get.mockReturnValue('false');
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
      } as unknown as PrismaService, config as unknown as ConfigService);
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

  it('only enables unreserved completed bookings with valid payment data', async () => {
    findShop.mockResolvedValue({ id: shop.id, name: shop.name, ownerId: 'owner' });
    const booking = {
      status: AppointmentStatus.COMPLETED, isWalkIn: false,
      completedAt: new Date('2020-01-01'), payoutManualReview: false,
      razorpayPaymentId: 'payment', razorpayOrderId: 'order',
      paymentAmountPaise: 5500, paymentAdvancePaise: 5000,
      paymentPlatformFeePaise: 500,
    };
    findBookings.mockResolvedValue([
      { ...booking, id: 'ready' },
      { ...booking, id: 'settled' },
      { ...booking, id: 'reserved' },
      { ...booking, id: 'processed' },
      { ...booking, id: 'cancelled', status: AppointmentStatus.CANCELLED },
      { ...booking, id: 'missing', razorpayOrderId: null },
    ]);
    findTransfers.mockResolvedValue([
      { appointmentId: 'settled', amountPaise: 5000, transfer: { status: 'MANUAL_SETTLED', createdAt: new Date() } },
      { appointmentId: 'reserved', amountPaise: 5000, transfer: { status: 'MANUAL_REVIEW', createdAt: new Date() } },
      { appointmentId: 'processed', amountPaise: 5000, transfer: { status: 'PROCESSED', createdAt: new Date() } },
    ]);
    const result = await service.getShopPaymentHistory(shop.id, 0);
    expect(result.bookings.map((item) => [item.settlement.status, item.settlement.canSettle])).toEqual([
      ['READY', true], ['MANUAL_SETTLED', false], ['MANUAL_REVIEW', false],
      ['PROCESSED', false], ['REVIEW', false], ['REVIEW', false],
    ]);
    config.get.mockReturnValue('true');
    const routeEnabled = await service.getShopPaymentHistory(shop.id, 0);
    expect(routeEnabled.bookings[0].settlement).toMatchObject({ status: 'ROUTE_ENABLED', canSettle: false });
  });

  it('renders settlement and reserved transfer states distinctly', () => {
    const html = readFileSync(join(process.cwd(), 'public', 'admin', 'index.html'), 'utf8');
    const start = html.indexOf('function settlementButton(row)');
    const end = html.indexOf('async function loadShopPaymentHistory', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const render = runInNewContext(`${html.slice(start, end)}; settlementButton`, {
      escapeHtml: String, paise: (amount: number) => `Rs ${amount / 100}`,
    }) as (row: object) => string;
    expect(render({ id: 'a', paymentAdvancePaise: 5000, settlement: { canSettle: true } })).toContain('Settle Rs 50');
    expect(render({ settlement: { canSettle: false, status: 'MANUAL_SETTLED', amountPaise: 5000 } })).toContain('disabled>Settled Rs 50');
    expect(render({ settlement: { canSettle: false, status: 'MANUAL_REVIEW' } })).toContain('Route: MANUAL REVIEW');
    expect(render({ settlement: { canSettle: false, status: 'PROCESSED' } })).toContain('Route processed');
  });

  it('confirms an already-made payment before recording it without a user-entered reference', async () => {
    const html = readFileSync(join(process.cwd(), 'public', 'admin', 'index.html'), 'utf8');
    const start = html.indexOf('$("payment-history-content").addEventListener("click"');
    const end = html.indexOf('\n        });', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const data = {
      shop: { id: 'shop', name: 'Shop', ownerId: 'owner' }, page: 0,
      bookings: [{ id: 'booking', customerName: 'Customer', razorpayPaymentId: 'payment', paymentAdvancePaise: 5000, settlement: { canSettle: true } }],
    };
    const button = { dataset: { id: 'booking' }, disabled: false };
    const event = { target: { closest: (selector: string) => selector === '.settle-booking' ? button : null } };
    let handler: (event: object) => Promise<void> = async () => { throw new Error('Missing click handler'); };
    const confirm = jest.fn((_message: string): boolean => false);
    const api = jest.fn(async (_path: string, _options: { body: string }) => ({}));
    const reload = jest.fn().mockResolvedValue(undefined);
    runInNewContext(html.slice(start, end + '\n        });'.length), {
      $: () => ({ addEventListener: (_event: string, callback: typeof handler) => { handler = callback; } }),
      state: { paymentHistoryData: data }, window: { confirm }, api,
      loadShopPaymentHistory: reload, showMessage: jest.fn(), paise: () => 'Rs 50',
    });
    await handler(event);
    expect(api).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await handler(event);
    expect(confirm.mock.calls[0][0]).toContain('already paid');
    expect(api).toHaveBeenCalledTimes(1);
    expect(JSON.parse(api.mock.calls[0][1].body as string)).toEqual({
      ownerId: 'owner', bookingIds: ['booking'], paymentIds: ['payment'],
      amountPaise: 5000, reference: 'Manually paid; no reference provided',
    });
    expect(reload).toHaveBeenCalledWith('shop', 0);
  });
});
