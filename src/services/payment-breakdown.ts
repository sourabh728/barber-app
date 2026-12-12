export const FULL_ONLINE_BELOW_INR = 100;
export const ADVANCE_PERCENT = 50;
export const PLATFORM_FEE_PERCENT = 2;
export const GATEWAY_FEE_PERCENT = 2;
export const GATEWAY_FEE_GST_PERCENT = 18;

export type PaymentBreakdown = {
  totalPaise: number;
  advancePercent: number;
  advancePaise: number;
  platformFeePaise: number;
  gatewayFeePaise: number;
  payablePaise: number;
  balanceAtShopPaise: number;
};

/**
 * Preview only: mirrors backend/src/payments/payment-breakdown.ts. The server
 * computes the amount that is actually charged.
 */
export function computePaymentBreakdown(totalInr: number): PaymentBreakdown {
  const totalPaise = Math.max(0, Math.round(totalInr)) * 100;
  const advancePercent =
    totalInr >= FULL_ONLINE_BELOW_INR ? ADVANCE_PERCENT : 100;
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

  return {
    totalPaise,
    advancePercent,
    advancePaise,
    platformFeePaise,
    gatewayFeePaise,
    payablePaise: advancePaise + platformFeePaise + gatewayFeePaise,
    balanceAtShopPaise: totalPaise - advancePaise,
  };
}

export function formatPaise(paise: number) {
  const rupees = paise / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}
