import type { CustomerBooking } from "@/services/customer-bookings-api";

export function customerServiceQrBookingId(
  bookings: Pick<CustomerBooking, "id" | "status" | "arrivedAt" | "actualStartAt">[],
) {
  const eligible = bookings.filter(
    (booking) =>
      booking.status === "CONFIRMED" &&
      booking.arrivedAt &&
      !booking.actualStartAt,
  );
  return eligible.length === 1 ? eligible[0].id : null;
}
