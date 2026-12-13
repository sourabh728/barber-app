import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { UserRole } from '../../generated/prisma/enums';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import {
  ReviewPayoutMethodDto,
  SubmitPayoutMethodDto,
} from './payout-method.dto';
import { PayoutMethodsController } from './payout-methods.controller';

jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuard {},
}));

it('validates UPI input and requires a reason for rejection', () => {
  const valid = plainToInstance(SubmitPayoutMethodDto, {
    accountName: ' Test Owner ',
    upiId: ' test@upi ',
  });
  expect(validateSync(valid)).toHaveLength(0);
  expect(valid.upiId).toBe('test@upi');
  const invalid = plainToInstance(SubmitPayoutMethodDto, {
    accountName: '  ',
    upiId: 'not-an-id',
  });
  expect(validateSync(invalid).map((error) => error.property)).toEqual(
    expect.arrayContaining(['accountName', 'upiId']),
  );
  expect(
    validateSync(
      plainToInstance(ReviewPayoutMethodDto, {
        decision: 'REJECTED',
        revision: 1,
        reason: '  ',
      }),
    ),
  ).not.toHaveLength(0);
});

it('restricts submissions to barbers and reviews to administrators', () => {
  const submit: unknown = Reflect.get(
    PayoutMethodsController.prototype,
    'submit',
  );
  const review: unknown = Reflect.get(
    PayoutMethodsController.prototype,
    'review',
  );
  if (typeof submit !== 'function' || typeof review !== 'function') {
    throw new Error('Review endpoints are missing');
  }
  expect(Reflect.getMetadata(ROLES_KEY, submit)).toEqual([UserRole.BARBER]);
  expect(Reflect.getMetadata(ROLES_KEY, review)).toEqual([UserRole.ADMIN]);
});

it('persists reminders, review transitions and notifications atomically', () => {
  expect(() =>
    execFileSync(
      process.execPath,
      [
        '-r',
        'reflect-metadata',
        '-r',
        'ts-node/register/transpile-only',
        join(process.cwd(), 'test', 'payout-methods.cjs'),
      ],
      { stdio: 'pipe', timeout: 60_000 },
    ),
  ).not.toThrow();
}, 70_000);
