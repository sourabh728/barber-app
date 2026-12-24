import { AppointmentStatus } from '../../generated/prisma/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { AppointmentReminderService } from './appointment-reminder.service';
import { PrismaService } from '../prisma/prisma.service';
import { VerificationService } from '../verification/verification.service';
import { ShopService } from './shop.service';

it('does not apply an outstanding slot response after customer cancellation', async () => {
  const updatedAt = new Date();
  const update = jest.fn();
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([
      {
        status: AppointmentStatus.CANCELLED,
        updatedAt,
        cancelReason: 'Cancelled by customer',
        cancellationPolicyVersion: '2026-12-17',
      },
    ]),
    appointment: { update },
  };
  const prisma = {
    appointment: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'booking',
        status: AppointmentStatus.CONFIRMED,
        updatedAt,
        proposedDate: new Date(),
        proposedStartTime: '12:00',
        proposedEndTime: '12:30',
      }),
    },
    $transaction: jest
      .fn()
      .mockImplementation((callback: (value: typeof tx) => unknown) =>
        callback(tx),
      ),
  } as unknown as PrismaService;
  const service = new ShopService(
    prisma,
    {} as NotificationsService,
    {} as VerificationService,
    {} as AppointmentReminderService,
  );

  await expect(
    service.respondToSlotSuggestion('customer', 'booking', false),
  ).rejects.toThrow('cannot be reopened or edited');
  expect(update).not.toHaveBeenCalled();
});
