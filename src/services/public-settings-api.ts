import { api } from "@/services/api";
import {
  ADVANCE_PERCENT,
  computePaymentBreakdown,
  formatPaise,
  FULL_ONLINE_BELOW_INR,
} from "@/services/payment-breakdown";

export type PaymentMode =
  | "PAY_AT_SHOP"
  | "ONLINE_FEE_REST_AT_SHOP"
  | "PERCENTAGE_ONLINE_REST_AT_SHOP";

export type PublicAppSettings = {
  maintenanceEnabled: boolean;
  maintenanceMessage: string;
  maintenanceUntil: string | null;
  paymentMode: PaymentMode;
  bookingFeeInr: number;
  payoutAccountName: string | null;
  payoutUpiId: string | null;
  payoutBankName: string | null;
  payoutAccountLast4: string | null;
  payoutIfsc: string | null;
};

export async function fetchPublicSettings(signal?: AbortSignal) {
  const response = await api.get<PublicAppSettings>("/settings/public", { signal });
  return response.data;
}

export function formatPaymentLabel(
  settings: Pick<
    PublicAppSettings,
    "paymentMode" | "bookingFeeInr"
  > | null,
  priceInr?: number,
): string {
  if (!settings || settings.paymentMode === "PAY_AT_SHOP") {
    return priceInr != null
      ? `₹${priceInr.toLocaleString("en-IN")} · Pay at shop`
      : "Pay at shop";
  }

  if (priceInr == null) {
    return `Pay a ${ADVANCE_PERCENT}% advance online with Razorpay (full amount under ₹${FULL_ONLINE_BELOW_INR}) · rest at shop after service`;
  }

  const breakdown = computePaymentBreakdown(priceInr);
  if (breakdown.balanceAtShopPaise === 0) {
    return `Pay ${formatPaise(breakdown.payablePaise)} online with Razorpay (full amount + fees)`;
  }
  return `Pay ${formatPaise(breakdown.payablePaise)} online with Razorpay (${breakdown.advancePercent}% advance + fees) · rest ${formatPaise(breakdown.balanceAtShopPaise)} at shop`;
}
