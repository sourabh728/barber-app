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
  ManualSettlementDto,
  SubmitRouteAccountDto,
} from './route-account.dto';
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

  it('requires a reference and distinct booking and payment identifiers', () => {
    const invalid = plainToInstance(ManualSettlementDto, {
      ownerId: 'owner',
      bookingIds: ['booking', 'booking'],
      paymentIds: ['payment', 'payment'],
      amountPaise: 100,
      reference: '  ',
    });
    expect(validateSync(invalid).map((error) => error.property)).toEqual(
      expect.arrayContaining(['bookingIds', 'paymentIds', 'reference']),
    );
  });

  it('shows the full pending total and updates it after a settlement', () => {
    const html = readFileSync(
      join(process.cwd(), 'public', 'admin', 'index.html'),
      'utf8',
    );
    const start = html.indexOf('function renderManualSettlements()');
    const end = html.indexOf('async function loadManualSettlements()', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const groups = [10000, 20200, 30050, 40100, 50050].map(
      (pendingPaise, index) => ({
        ownerId: `owner${index}`,
        ownerName: `Owner ${index}`,
        shopNames: [`Shop ${index}`],
        pendingPaise,
        bookingCount: index === 1 || index === 4 ? 2 : 1,
        batchPaise: pendingPaise,
        bookings: [],
      }),
    );
    const state = {
      manualSettlements: {
        manualEnabled: true,
        reviewCount: 0,
        groups,
        history: [],
      },
      routeReviews: [
        {
          ownerId: 'owner0',
          state: 'IN_REVIEW',
          details: { upiId: 'new@upi', beneficiaryName: 'Owner 0' },
        },
      ],
      routeLoaded: true,
      payoutReviews: [
        {
          ownerId: 'owner0',
          status: 'REJECTED',
          upiId: 'old@upi',
          accountName: 'Owner 0',
        },
      ],
    };
    const elements: Record<string, { innerHTML: string }> = {
      'manual-settlements': { innerHTML: '' },
      'manual-settlement-history': { innerHTML: '' },
    };
    const render = () => {
      runInNewContext(`${html.slice(start, end)}; renderManualSettlements();`, {
        state,
        $: (id: string) => elements[id],
        escapeHtml: String,
        money: (value: number) => `₹${value.toLocaleString('en-IN')}`,
      });
    };
    render();
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Shop(s): Shop 0',
    );
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Route submission: new@upi (Owner 0 · IN_REVIEW)',
    );
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Payment method: old@upi (Owner 0 · REJECTED)',
    );
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Not submitted. Obtain and verify UPI details with the barber.',
    );
    state.routeReviews.length = 0;
    state.routeLoaded = false;
    render();
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Linked-account details unavailable. Obtain and verify UPI details with the barber.',
    );
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Shop owners awaiting payment</div><div class="metric-value">5',
    );
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Pending bookings</div><div class="metric-value">7',
    );
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Total eligible pending</div><div class="metric-value">₹1,504',
    );
    groups.pop();
    render();
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Total eligible pending</div><div class="metric-value">₹1,003.5',
    );
    groups.length = 0;
    render();
    expect(elements['manual-settlements'].innerHTML).toContain(
      'Total eligible pending</div><div class="metric-value">₹0',
    );
  });

  it('shows cancellation refund and shop share for manual processing', async () => {
    const html = readFileSync(
      join(process.cwd(), 'public', 'admin', 'index.html'),
      'utf8',
    );
    const start = html.indexOf('async function loadCancellationSettlements()');
    const end = html.indexOf('$("refresh-cancellation-settlements")', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const element = { innerHTML: '' };
    const result = runInNewContext(
      `${html.slice(start, end)}; loadCancellationSettlements();`,
      {
        state: { token: 'token', payoutReviews: [], routeReviews: [] },
        api: () =>
          Promise.resolve({
            pending: [
              {
                id: 's1',
                shopName: 'Shop',
                appointmentId: 'b1',
                paymentId: 'p1',
                ownerId: 'o1',
                cancelledAt: '2026-12-17T00:00:00Z',
                advancePaise: 10000,
                feesPaise: 600,
                penaltyPercent: 5,
                refundPaise: 9500,
                barberPaise: 250,
                platformPaise: 250,
                refundRecordedAt: null,
                barberRecordedAt: null,
              },
            ],
            history: [],
          }),
        $: () => element,
        escapeHtml: String,
        money: (value: number) => `₹${value}`,
      },
    ) as Promise<void>;
    await result;
    expect(element.innerHTML).toContain('Customer refund: ₹95');
    expect(element.innerHTML).toContain('Shop share: ₹2.5');
    expect(element.innerHTML).toContain('Record customer refund');
    expect(element.innerHTML).toContain('Record shop payment');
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
