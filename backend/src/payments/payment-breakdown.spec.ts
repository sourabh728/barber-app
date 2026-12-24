import { computePaymentBreakdown } from './payment-breakdown';

describe('computePaymentBreakdown', () => {
  it('charges a 50% advance with platform and gateway fees from ₹100', () => {
    expect(computePaymentBreakdown(100)).toEqual({
      totalPaise: 10_000,
      advancePercent: 50,
      advancePaise: 5_000,
      platformFeePaise: 200,
      gatewayFeePaise: 123,
      payablePaise: 5_323,
      balanceAtShopPaise: 5_000,
    });
  });

  it('collects the full amount online below ₹100', () => {
    expect(computePaymentBreakdown(30)).toMatchObject({
      advancePercent: 100,
      advancePaise: 3_000,
      payablePaise: 3_132,
      balanceAtShopPaise: 0,
    });
    expect(computePaymentBreakdown(50)).toMatchObject({
      advancePercent: 100,
      advancePaise: 5_000,
      balanceAtShopPaise: 0,
    });
    expect(computePaymentBreakdown(99)).toMatchObject({
      advancePercent: 100,
      advancePaise: 9_900,
      balanceAtShopPaise: 0,
    });
  });

  it('keeps the payable amount equal to the sum of its parts', () => {
    const breakdown = computePaymentBreakdown(251);
    expect(breakdown.advancePaise).toBe(12_550);
    expect(breakdown.payablePaise).toBe(
      breakdown.advancePaise +
        breakdown.platformFeePaise +
        breakdown.gatewayFeePaise,
    );
  });

  it('rejects invalid totals', () => {
    expect(() => computePaymentBreakdown(0)).toThrow(RangeError);
    expect(() => computePaymentBreakdown(10.5)).toThrow(RangeError);
  });
});
