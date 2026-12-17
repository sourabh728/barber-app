import assert from "node:assert/strict";
import test from "node:test";

import { computePaymentBreakdown, formatPaise } from "../src/services/payment-breakdown.ts";

test("formats the advance, fees, total and remaining balance for a ₹100 booking", () => {
  const breakdown = computePaymentBreakdown(100);
  assert.deepEqual(
    [
      breakdown.totalPaise,
      breakdown.advancePaise,
      breakdown.platformFeePaise,
      breakdown.gatewayFeePaise,
      breakdown.payablePaise,
      breakdown.balanceAtShopPaise,
    ].map(formatPaise),
    ["₹100", "₹50", "₹2", "₹1.23", "₹53.23", "₹50"],
  );
});

test("a booking below ₹100 displays the full amount online with no remaining balance", () => {
  const breakdown = computePaymentBreakdown(50);
  assert.equal(breakdown.advancePercent, 100);
  assert.equal(formatPaise(breakdown.advancePaise), "₹50");
  assert.equal(formatPaise(breakdown.payablePaise), "₹52.20");
  assert.equal(breakdown.balanceAtShopPaise, 0);
});
