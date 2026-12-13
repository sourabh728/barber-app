import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { CreateAppointmentDto } from './create-appointment.dto';
import { CreateCustomerAppointmentDto } from './create-customer-appointment.dto';

describe('booking minimum', () => {
  const validBooking = {
    serviceName: 'Haircut',
    date: '2026-12-13',
    startTime: '10:00',
    endTime: '10:30',
  };

  it.each([CreateAppointmentDto, CreateCustomerAppointmentDto])(
    'rejects totals below ₹50 and accepts ₹50 in %p',
    (Dto) => {
      const below = plainToInstance(Dto, { ...validBooking, priceInr: 49 });
      const minimum = plainToInstance(Dto, { ...validBooking, priceInr: 50 });
      expect(
        validateSync(below).some((error) => error.property === 'priceInr'),
      ).toBe(true);
      expect(
        validateSync(minimum).some((error) => error.property === 'priceInr'),
      ).toBe(false);
    },
  );
});
