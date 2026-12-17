import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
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

it('offers QR assignment only for approved shops and changes the label after assignment', () => {
  const html = readFileSync(join(process.cwd(), 'public', 'admin', 'index.html'), 'utf8');
  const start = html.indexOf('function renderPayoutReviews()');
  const end = html.indexOf('function routeCard(', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const target = { innerHTML: '' };
  const shop = { id: 'shop-1', name: 'Shop', phone: null, email: null };
  const state = {
    payoutReviews: [{
      id: 'review', status: 'APPROVED', owner: { name: 'Owner', email: 'owner@example.test', shops: [shop] },
      accountName: 'Owner', upiId: 'owner@upi',
    }],
    qrCodes: [] as { shopId: string }[],
  };
  const render = () => runInNewContext(
    `${html.slice(start, end)}; renderPayoutReviews();`,
    { state, $: () => target, escapeHtml: String },
  );
  render();
  expect(target.innerHTML).toContain('Assign a QR');
  state.qrCodes.push({ shopId: shop.id });
  render();
  expect(target.innerHTML).toContain('Change QR');
  state.payoutReviews[0].status = 'REJECTED';
  render();
  expect(target.innerHTML).not.toContain('assign-qr');
});
