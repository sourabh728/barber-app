/** Bookings below this total are paid fully online. */
export const FULL_ONLINE_BELOW_INR = 100;
export const ADVANCE_PERCENT = 50;
export const PLATFORM_FEE_PERCENT = 2;
export const GATEWAY_FEE_PERCENT = 2;
export const GATEWAY_FEE_GST_PERCENT = 18;

export type PaymentBreakdown = {
  totalPaise: number;
  advancePercent: number;
  advancePaise: number;
  /** 2% of the full booking total. */
  platformFeePaise: number;
  /** Gateway fee (2%) plus 18% GST on it, charged on advance + platform fee. */
  gatewayFeePaise: number;
  /** Amount charged online: advance + platform fee + gateway fee. */
  payablePaise: number;
  balanceAtShopPaise: number;
};

/**
 * Mirror of src/services/payment-breakdown.ts in the mobile app; keep the two
 * in sync. All math is done in paise with a single rounding per line.
 */
export function computePaymentBreakdown(totalInr: number): PaymentBreakdown {
  if (!Number.isSafeInteger(totalInr) || totalInr <= 0) {
    throw new RangeError('The booking total must be a positive whole number');
  }

  const totalPaise = totalInr * 100;
  const advancePercent = totalInr >= FULL_ONLINE_BELOW_INR ? ADVANCE_PERCENT : 100;
  const advancePaise = Math.round((totalPaise * advancePercent) / 100);
  const platformFeePaise = Math.round(
    (totalPaise * PLATFORM_FEE_PERCENT) / 100,
  );
  const gatewayFeePaise = Math.round(
    ((advancePaise + platformFeePaise) *
      GATEWAY_FEE_PERCENT *
      (100 + GATEWAY_FEE_GST_PERCENT)) /
      10_000,
  );
  const payablePaise = advancePaise + platformFeePaise + gatewayFeePaise;

  return {
    totalPaise,
    advancePercent,
    advancePaise,
    platformFeePaise,
    gatewayFeePaise,
    payablePaise,
    balanceAtShopPaise: totalPaise - advancePaise,
  };
}
