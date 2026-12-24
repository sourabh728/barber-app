import assert from "node:assert/strict";
import { test } from "node:test";

import { customerServiceQrBookingId } from "../src/utils/customer-service-qr.ts";

test("selects the only checked-in booking that has not started", () => {
  assert.equal(customerServiceQrBookingId([
    { id: "waiting", status: "CONFIRMED", arrivedAt: null, actualStartAt: null },
    { id: "ready", status: "CONFIRMED", arrivedAt: "2026-12-24", actualStartAt: null },
    { id: "started", status: "IN_PROGRESS", arrivedAt: "2026-12-24", actualStartAt: "2026-12-24" },
  ]), "ready");
});

test("falls back to booking history when none or multiple service QRs are available", () => {
  assert.equal(customerServiceQrBookingId([]), null);
  assert.equal(customerServiceQrBookingId([
    { id: "waiting", status: "CONFIRMED", arrivedAt: null, actualStartAt: null },
    { id: "started", status: "CONFIRMED", arrivedAt: "2026-12-24", actualStartAt: "2026-12-24" },
    { id: "cancelled", status: "CANCELLED", arrivedAt: "2026-12-24", actualStartAt: null },
  ]), null);
  assert.equal(customerServiceQrBookingId([
    { id: "first", status: "CONFIRMED", arrivedAt: "2026-12-24", actualStartAt: null },
    { id: "second", status: "CONFIRMED", arrivedAt: "2026-12-24", actualStartAt: null },
  ]), null);
});
