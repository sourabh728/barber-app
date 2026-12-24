import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { CreateAppointmentDto } from './create-appointment.dto';
import { CreateCustomerAppointmentDto } from './create-customer-appointment.dto';
import { CreateShopServiceDto } from './create-shop-service.dto';

describe('booking minimum', () => {
  const validBooking = {
    serviceName: 'Haircut',
    date: '2026-12-13',
    startTime: '10:00',
    endTime: '10:30',
  };

  it.each([CreateAppointmentDto, CreateCustomerAppointmentDto])(
    'rejects totals below ₹30 and accepts ₹30 in %p',
    (Dto) => {
      const below = plainToInstance(Dto, { ...validBooking, priceInr: 29 });
      const minimum = plainToInstance(Dto, { ...validBooking, priceInr: 30 });
      expect(
        validateSync(below).some((error) => error.property === 'priceInr'),
      ).toBe(true);
      expect(
        validateSync(minimum).some((error) => error.property === 'priceInr'),
      ).toBe(false);
    },
  );
});

describe('service price minimum', () => {
  it('rejects prices below ₹30 and accepts ₹30', () => {
    const below = plainToInstance(CreateShopServiceDto, {
      name: 'Haircut',
      priceInr: 29,
    });
    const minimum = plainToInstance(CreateShopServiceDto, {
      name: 'Haircut',
      priceInr: 30,
    });
    expect(
      validateSync(below).some((error) => error.property === 'priceInr'),
    ).toBe(true);
    expect(
      validateSync(minimum).some((error) => error.property === 'priceInr'),
    ).toBe(false);
  });
});
