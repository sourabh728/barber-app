import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';

export type CreateNotificationInput = {
  userId: string;
  title: string;
  body: string;
  href?: string | null;
  appointmentId?: string | null;
  /** When true, also attempt Expo push to the user's registered device. */
  push?: boolean;
  /** Android notification channel id (must exist on device). */
  channelId?: string;
  /** Extra data payload for the client. */
  data?: Record<string, string>;
  /** Maximum delivery delay in seconds. */
  ttl?: number;
};

type ExpoPushTicket = {
  status?: string;
  id?: string;
  message?: string;
  details?: { error?: string };
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateNotificationInput) {
    const notification = await this.prisma.notification.create({
      data: {
        userId: input.userId,
        title: input.title,
        body: input.body,
        href: input.href ?? null,
        appointmentId: input.appointmentId ?? null,
      },
    });

    if (input.push) {
      void this.sendPushToUser(input.userId, {
        title: input.title,
        body: input.body,
        href: input.href ?? null,
        appointmentId: input.appointmentId ?? null,
        channelId: input.channelId ?? 'booking-requests',
        data: input.data,
        ttl: input.ttl,
      }).catch((error: unknown) => {
        this.logger.error(
          `Could not send push to user ${input.userId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }

    return notification;
  }

  async createMany(inputs: CreateNotificationInput[]) {
    if (inputs.length === 0) {
      return { count: 0 };
    }

    return this.prisma.notification.createMany({
      data: inputs.map((input) => ({
        userId: input.userId,
        title: input.title,
        body: input.body,
        href: input.href ?? null,
        appointmentId: input.appointmentId ?? null,
      })),
    });
  }

  async registerPushToken(userId: string, token: string, bookingAlertChannel = false) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { expoPushToken: token.trim(), bookingAlertChannel },
    });
    return { ok: true as const };
  }

  async clearPushToken(userId: string, token?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { expoPushToken: true },
    });
    if (!user?.expoPushToken) {
      return { ok: true as const };
    }
    if (token && user.expoPushToken !== token.trim()) {
      return { ok: true as const };
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { expoPushToken: null },
    });
    return { ok: true as const };
  }

  async sendPushToUser(
    userId: string,
    payload: {
      title: string;
      body: string;
      href?: string | null;
      appointmentId?: string | null;
      channelId?: string;
      data?: Record<string, string>;
      ttl?: number;
    },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { expoPushToken: true, bookingAlertChannel: true },
    });
    const token = user?.expoPushToken?.trim();
    if (!token) {
      this.logger.warn(`No push token registered for user ${userId}`);
      return { sent: false as const, reason: 'no_token' as const };
    }

    const useBookingAlert = user?.bookingAlertChannel && payload.data?.type === 'NEW_BOOKING_REQUEST';
    const message = {
      to: token,
      sound: useBookingAlert ? 'booking_alert.wav' : 'default',
      priority: 'high' as const,
      channelId: useBookingAlert ? 'booking-requests-alert-v2' : payload.channelId ?? 'booking-requests',
      ...(payload.ttl !== undefined ? { ttl: payload.ttl } : {}),
      title: payload.title,
      body: payload.body,
      data: {
        type: payload.data?.type ?? 'NOTIFICATION',
        href: payload.href ?? '/',
        appointmentId: payload.appointmentId ?? '',
        ...payload.data,
      },
    };

    try {
      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        this.logger.warn(
          `Expo push HTTP ${response.status} for user ${userId}`,
        );
        return { sent: false as const, reason: 'http_error' as const };
      }

      const json = (await response.json()) as {
        data?: ExpoPushTicket | ExpoPushTicket[];
      };
      const ticket = Array.isArray(json.data) ? json.data[0] : json.data;
      if (ticket?.status === 'error') {
        this.logger.warn(
          `Expo push error for user ${userId}: ${ticket.message ?? ticket.details?.error}`,
        );
        if (
          ticket.details?.error === 'DeviceNotRegistered' ||
          ticket.message?.includes('not a registered push notification recipient')
        ) {
          await this.prisma.user.updateMany({
            where: { id: userId, expoPushToken: token },
            data: { expoPushToken: null },
          });
        }
        return { sent: false as const, reason: 'expo_error' as const };
      }

      if (ticket?.status !== 'ok' || typeof ticket.id !== 'string' || !ticket.id) {
        this.logger.warn(`Invalid Expo push response for user ${userId}`);
        return { sent: false as const, reason: 'expo_error' as const };
      }
      return { sent: true as const };
    } catch (error) {
      this.logger.warn(
        `Expo push failed for user ${userId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { sent: false as const, reason: 'network' as const };
    }
  }

  async listForUser(userId: string, limit = 50) {
    const notifications = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 100),
    });

    return notifications.map((item) => ({
      id: item.id,
      title: item.title,
      body: item.body,
      href: item.href,
      appointmentId: item.appointmentId,
      readAt: item.readAt,
      createdAt: item.createdAt,
      isRead: Boolean(item.readAt),
    }));
  }

  async unreadCount(userId: string) {
    const count = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { count };
  }

  async markRead(userId: string, notificationId: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });

    if (!existing) {
      return null;
    }

    if (existing.readAt) {
      return existing;
    }

    return this.prisma.notification.update({
      where: { id: existing.id },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string) {
    await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });

    return { ok: true };
  }
}
