import type { CustomerBooking } from "../services/customer-bookings-api";

export function nextBookingToPay(
  bookings: CustomerBooking[],
  alreadyShown: ReadonlySet<string>,
) {
  return (
    bookings
      .filter(
        (booking) =>
          booking.status === "CONFIRMED" &&
          booking.paymentStatus !== "PAID" &&
          !booking.paymentAwaitingCapture &&
          !alreadyShown.has(booking.id),
      )
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.startTime.localeCompare(b.startTime) ||
          a.id.localeCompare(b.id),
      )[0] ?? null
  );
}
