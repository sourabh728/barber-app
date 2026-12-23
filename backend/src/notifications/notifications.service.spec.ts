import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

describe('notification push delivery', () => {
  const findUnique = jest.fn();
  const updateMany = jest.fn();
  const notificationCreate = jest.fn();
  const service = new NotificationsService({
    user: { findUnique, updateMany },
    notification: { create: notificationCreate },
  } as unknown as PrismaService);
  const token = 'ExpoPushToken[test-device]';

  beforeEach(() => {
    jest.resetAllMocks();
    findUnique.mockResolvedValue({ expoPushToken: token });
  });

  afterEach(() => jest.restoreAllMocks());

  it('sends an urgent booking notification with its expiration and destination', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { status: 'ok', id: 'ticket' } }), { status: 200 }),
    );
    await expect(service.sendPushToUser('barber', {
      title: 'New booking request',
      body: 'A new booking',
      href: '/',
      appointmentId: 'booking-1',
      channelId: 'booking-requests',
      data: { type: 'NEW_BOOKING_REQUEST' },
      ttl: 59,
    })).resolves.toEqual({ sent: true });
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(options.body as string)).toMatchObject({
      to: token,
      priority: 'high',
      channelId: 'booking-requests',
      sound: 'default',
      ttl: 59,
      data: { type: 'NEW_BOOKING_REQUEST', href: '/', appointmentId: 'booking-1' },
    });
  });

  it('reports a missing Expo ticket as a failure', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ errors: [{ message: 'Unavailable' }] }), { status: 200 }),
    );
    await expect(service.sendPushToUser('barber', { title: 'Booking', body: 'New' }))
      .resolves.toEqual({ sent: false, reason: 'expo_error' });
  });

  it('clears an invalid token only if that same token is still registered', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: { status: 'error', details: { error: 'DeviceNotRegistered' } } }), { status: 200 }),
    );
    await service.sendPushToUser('barber', { title: 'Booking', body: 'New' });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'barber', expoPushToken: token },
      data: { expoPushToken: null },
    });
  });
});
