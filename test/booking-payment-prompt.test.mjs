import assert from "node:assert/strict";
import { test } from "node:test";

import { nextBookingToPay } from "../src/utils/booking-payment-prompt.ts";

const booking = (id, status, paymentStatus, date, startTime) => ({
  id, status, paymentStatus, date, startTime,
});

test("chooses the earliest approved unpaid booking that has not been shown", () => {
  const bookings = [
    booking("later", "CONFIRMED", "PENDING", "2026-12-16", "10:00"),
    booking("paid", "CONFIRMED", "PAID", "2026-12-14", "09:00"),
    booking("waiting", "PENDING", "NOT_REQUIRED", "2026-12-14", "08:00"),
    booking("first", "CONFIRMED", "NOT_REQUIRED", "2026-12-15", "09:00"),
  ];

  assert.equal(nextBookingToPay(bookings, new Set()).id, "first");
  assert.equal(nextBookingToPay(bookings, new Set(["first"])).id, "later");
  assert.equal(nextBookingToPay(bookings, new Set(["first", "later"])), null);
});

test("does not prompt for rejected, cancelled, or in-progress bookings", () => {
  const bookings = ["REJECTED", "CANCELLED", "IN_PROGRESS"].map((status) =>
    booking(status, status, "PENDING", "2026-12-15", "09:00"),
  );
  assert.equal(nextBookingToPay(bookings, new Set()), null);
});

test("prompts when a pending booking becomes approved, but not after payment", () => {
  const request = booking("request", "PENDING", "NOT_REQUIRED", "2026-12-15", "09:00");
  assert.equal(nextBookingToPay([request], new Set()), null);
  const approved = { ...request, status: "CONFIRMED" };
  assert.equal(nextBookingToPay([approved], new Set()).id, "request");
  assert.equal(nextBookingToPay([{ ...approved, paymentStatus: "PAID" }], new Set()), null);
  assert.equal(nextBookingToPay([{ ...approved, paymentAwaitingCapture: true }], new Set()), null);
});
