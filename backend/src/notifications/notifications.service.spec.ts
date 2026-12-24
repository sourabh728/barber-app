import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

describe('notification push delivery', () => {
  const findUnique = jest.fn();
  const updateMany = jest.fn();
  const update = jest.fn();
  const notificationCreate = jest.fn();
  const service = new NotificationsService({
    user: { findUnique, updateMany, update },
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

  it('uses the custom alert only for registered devices and new bookings', async () => {
    findUnique.mockResolvedValue({ expoPushToken: token, bookingAlertChannel: true });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ data: { status: 'ok', id: 'ticket' } }), { status: 200 }),
    );
    await expect(service.sendPushToUser('barber', {
      title: 'Booking', body: 'New', data: { type: 'NEW_BOOKING_REQUEST' },
    })).resolves.toEqual({ sent: true });
    await expect(service.sendPushToUser('barber', {
      title: 'Update', body: 'Changed', channelId: 'booking-updates',
      data: { type: 'BOOKING_UPDATE' },
    })).resolves.toEqual({ sent: true });
    const first = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    const second = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    expect(first).toMatchObject({ channelId: 'booking-requests-alert-v2', sound: 'booking_alert.wav' });
    expect(second).toMatchObject({ channelId: 'booking-updates', sound: 'default' });
  });

  it('defaults old client registrations to the existing channel', async () => {
    await service.registerPushToken('barber', token);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'barber' },
      data: { expoPushToken: token, bookingAlertChannel: false },
    });
    await service.registerPushToken('barber', token, true);
    expect(update).toHaveBeenLastCalledWith({
      where: { id: 'barber' },
      data: { expoPushToken: token, bookingAlertChannel: true },
    });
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
