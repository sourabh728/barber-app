import type { AppointmentPaymentOrder } from "@/services/customer-bookings-api";

export type RazorpayPaymentResult = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

export function openAppointmentCheckout(
  _order: AppointmentPaymentOrder,
): Promise<RazorpayPaymentResult> {
  throw new Error("Razorpay checkout is only available in the Android app.");
}
