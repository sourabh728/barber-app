import assert from "node:assert/strict";
import { test } from "node:test";
import { approvalSecondsRemaining } from "../src/utils/approval-countdown.ts";

test("shows 60 through 1 before the deadline and stops at zero", () => {
  const deadline = 100_000;
  assert.equal(approvalSecondsRemaining(deadline, 40_000), 60);
  assert.equal(approvalSecondsRemaining(deadline, 40_001), 60);
  assert.equal(approvalSecondsRemaining(deadline, 41_000), 59);
  assert.equal(approvalSecondsRemaining(deadline, 99_999), 1);
  assert.equal(approvalSecondsRemaining(deadline, 100_000), 0);
  assert.equal(approvalSecondsRemaining(deadline, 110_000), 0);
  assert.equal(approvalSecondsRemaining(deadline, 0), 60);
});
