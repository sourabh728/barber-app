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
    config: {
      display: {
        blocks: {
          upi: { name: "Pay using UPI", instruments: [{ method: "upi" }] },
        },
        hide: [{ method: "upi", flows: ["collect"] }],
        sequence: ["block.upi"],
        preferences: { show_default_blocks: false },
      },
    },
  });
}
