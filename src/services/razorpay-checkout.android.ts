import RazorpayCheckout from "react-native-razorpay";

import type { AppointmentPaymentOrder } from "@/services/customer-bookings-api";
import type { RazorpayPaymentResult } from "@/services/razorpay-checkout";

export function openAppointmentCheckout(
  order: AppointmentPaymentOrder,
): Promise<RazorpayPaymentResult> {
  return RazorpayCheckout.open({
    key: order.keyId,
    amount: String(order.amount),
    currency: order.currency,
    name: "Trimshim",
    description: order.description,
    order_id: order.orderId,
    prefill: order.prefill,
    theme: { color: "#0B5A47" },
    // UPI (PhonePe, Google Pay and other installed apps) first, then the other methods.
    config: {
      display: {
        blocks: {
          upi: { name: "Pay using UPI", instruments: [{ method: "upi" }] },
        },
        sequence: ["block.upi"],
        preferences: { show_default_blocks: true },
      },
    },
  });
}
