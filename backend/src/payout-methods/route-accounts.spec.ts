import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { UserRole } from '../../generated/prisma/enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { SubmitRouteAccountDto } from './route-account.dto';
import { RouteAccountsController } from './route-accounts.controller';
import { RouteTransfersController } from './route-transfers.controller';
import { mostRecentSixPmIst } from './route-transfers.service';

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));
jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {},
}));

describe('Route onboarding and scheduling', () => {
  it('requires consent, a valid VPA and registered business PAN', () => {
    const data = {
      legalBusinessName: 'Example Shop',
      businessType: 'partnership',
      email: 'shop@example.test',
      phone: '+919876543210',
      beneficiaryName: 'Example Owner',
      upiId: 'owner@upi',
      pan: 'ABCDE1234F',
      tncAccepted: true,
    };
    expect(
      validateSync(plainToInstance(SubmitRouteAccountDto, data)),
    ).toHaveLength(0);
    const errors = validateSync(
      plainToInstance(SubmitRouteAccountDto, {
        ...data,
        pan: undefined,
        upiId: 'invalid',
        tncAccepted: false,
      }),
    );
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['pan', 'upiId', 'tncAccepted']),
    );
  });

  it('uses the most recent 6 pm in India, including across midnight UTC', () => {
    expect(
      mostRecentSixPmIst(new Date('2026-12-14T12:29:59.000Z')).toISOString(),
    ).toBe('2026-12-13T12:30:00.000Z');
    expect(
      mostRecentSixPmIst(new Date('2026-12-14T12:30:00.000Z')).toISOString(),
    ).toBe('2026-12-14T12:30:00.000Z');
    expect(
      mostRecentSixPmIst(new Date('2026-12-15T00:00:00.000Z')).toISOString(),
    ).toBe('2026-12-14T12:30:00.000Z');
  });

  it('restricts account creation and transfer actions to administrators', () => {
    const submit: unknown = Reflect.get(
      RouteAccountsController.prototype,
      'submit',
    );
    const create: unknown = Reflect.get(
      RouteAccountsController.prototype,
      'create',
    );
    if (typeof submit !== 'function' || typeof create !== 'function') {
      throw new Error('Route account endpoints are missing');
    }
    expect(Reflect.getMetadata(ROLES_KEY, submit)).toEqual([
      UserRole.BARBER,
      UserRole.ADMIN,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, create)).toEqual([UserRole.ADMIN]);
    expect(Reflect.getMetadata(ROLES_KEY, RouteTransfersController)).toEqual([
      UserRole.ADMIN,
    ]);
  });

  it('onboards accounts and safely batches and reconciles transfers', () => {
    expect(() =>
      execFileSync(
        process.execPath,
        [
          '-r',
          'reflect-metadata',
          '-r',
          'ts-node/register/transpile-only',
          join(process.cwd(), 'test', 'route-accounts.cjs'),
        ],
        { stdio: 'pipe', timeout: 90_000 },
      ),
    ).not.toThrow();
  }, 100_000);
});
