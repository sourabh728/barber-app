import { calculateCancellation } from './cancellation-policy';

describe('cancellation policy', () => {
  const date = new Date('2026-12-17T00:00:00.000Z');
  const slotStart = new Date('2026-12-17T06:30:00.000Z').getTime();

  it.each([
    [3 * 60, 5],
    [3 * 60 - 1, 7],
    [2 * 60, 7],
    [2 * 60 - 1, 10],
    [60, 10],
    [59, 15],
    [1, 15],
    [0, 50],
    [-29, 50],
  ])('charges %s minutes before start at %s%%', (minutes, percent) => {
    const now = new Date(slotStart - minutes * 60_000);
    expect(
      calculateCancellation(date, '12:00', '12:30', 10_000, 600, now),
    ).toMatchObject({ penaltyPercent: percent });
  });

  it('splits the example advance and keeps fees separate', () => {
    const now = new Date(slotStart - 3 * 60 * 60_000);
    expect(
      calculateCancellation(date, '12:00', '12:30', 10_000, 600, now),
    ).toEqual({
      penaltyPercent: 5,
      advancePaise: 10_000,
      feesPaise: 600,
      refundPaise: 9_500,
      barberPaise: 250,
      platformPaise: 250,
    });
  });

  it('preserves every paise when a penalty cannot be split evenly', () => {
    const now = new Date(slotStart - 3 * 60 * 60_000);
    const quote = calculateCancellation(date, '12:00', '12:30', 5_010, 0, now);
    expect(quote.refundPaise + quote.barberPaise + quote.platformPaise).toBe(
      5_010,
    );
    expect(quote.platformPaise - quote.barberPaise).toBeLessThanOrEqual(1);
  });

  it('rejects cancellations once the slot has ended', () => {
    expect(() =>
      calculateCancellation(
        date,
        '12:00',
        '12:30',
        10_000,
        600,
        new Date(slotStart + 30 * 60_000),
      ),
    ).toThrow('slot has ended');
  });
});
