import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { ShopService } from './shop.service';

it('creates and retries appointment reminders without duplicating them', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      [
        '-r',
        'reflect-metadata',
        '-r',
        'ts-node/register/transpile-only',
        join(process.cwd(), 'test', 'appointment-reminder.cjs'),
      ],
      { stdio: 'pipe', timeout: 60_000 },
    ),
  ).not.toThrow();
}, 70_000);

it('immediately checks newly confirmed shop appointments, but not pending ones', async () => {
  const reminders = {
    remindAppointment: jest.fn().mockResolvedValue(undefined),
  };
  const prisma = {
    shop: { findFirst: jest.fn().mockResolvedValue({ id: 'shop' }) },
    appointment: {
      create: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ ...data, id: 'booking', staff: null }),
        ),
    },
  };
  const service = new ShopService(
    prisma as never,
    {} as never,
    {} as never,
    reminders as never,
  );
  const details = {
    serviceName: 'Haircut',
    priceInr: 100,
    date: '2026-12-24',
    startTime: '10:00',
    endTime: '10:30',
  };
  await service.createMyAppointment('owner', details);
  expect(reminders.remindAppointment).not.toHaveBeenCalled();
  await service.createMyAppointment('owner', { ...details, isWalkIn: true });
  expect(reminders.remindAppointment).toHaveBeenCalledWith('booking');
});
