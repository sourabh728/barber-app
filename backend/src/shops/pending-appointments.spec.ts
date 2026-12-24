import { Test } from '@nestjs/testing';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { VerificationService } from '../verification/verification.service';
import { AppointmentReminderService } from './appointment-reminder.service';
import { ShopService } from './shop.service';

describe('pending appointments during shop setup', () => {
  it('returns an empty list when the barber has not created a shop', async () => {
    const prisma = {
      shop: { findFirst: jest.fn().mockResolvedValue(null) },
      appointment: { findMany: jest.fn() },
    };
    const module = await Test.createTestingModule({
      providers: [
        ShopService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: {} },
        { provide: VerificationService, useValue: {} },
        { provide: AppointmentReminderService, useValue: {} },
      ],
    }).compile();

    await expect(module.get(ShopService).listMyPendingAppointments('barber'))
      .resolves.toEqual([]);
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
  });
});
