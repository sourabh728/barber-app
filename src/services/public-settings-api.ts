import { api } from "@/services/api";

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

export async function fetchPublicSettings() {
  const response = await api.get<PublicAppSettings>("/settings/public");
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

  if (settings.paymentMode === "ONLINE_FEE_REST_AT_SHOP") {
    const fee =
      priceInr != null
        ? Math.min(priceInr, Math.max(0, settings.bookingFeeInr))
        : Math.max(0, settings.bookingFeeInr);
    const rest =
      priceInr != null
        ? ` · rest ₹${Math.max(0, priceInr - fee).toLocaleString("en-IN")} at shop`
        : " · rest at shop after service";
    return `Pay ₹${fee.toLocaleString("en-IN")} online with Razorpay${rest}`;
  }

  const percent = Math.max(1, Math.min(100, Number(settings.bookingFeeInr) || 0));
  const onlineAmount =
    priceInr != null ? Math.round((priceInr * percent) / 100) : null;
  const restAmount =
    priceInr != null ? Math.max(0, priceInr - (onlineAmount ?? 0)) : null;
  const restText =
    restAmount != null
      ? ` · rest ₹${restAmount.toLocaleString("en-IN")} at shop`
      : " · rest at shop after service";
  const amountText =
    onlineAmount != null ? ` (₹${onlineAmount.toLocaleString("en-IN")})` : "";
  return `Pay ${percent}% online with Razorpay${amountText}${restText}`;
}
