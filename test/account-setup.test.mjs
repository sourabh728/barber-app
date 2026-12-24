import assert from "node:assert/strict";
import { test } from "node:test";

import { accountSetupMessage } from "../src/utils/account-setup.ts";

test("prompts only for account details that are missing", () => {
  assert.equal(
    accountSetupMessage({ phone: null, hasPassword: false }),
    "Add your mobile number and set a password.",
  );
  assert.equal(
    accountSetupMessage({ phone: " ", hasPassword: true }),
    "Add your mobile number.",
  );
  assert.equal(
    accountSetupMessage({ phone: "9876543210", hasPassword: false }),
    "Set a password.",
  );
  assert.equal(
    accountSetupMessage({ phone: "9876543210", hasPassword: true }),
    null,
  );
});
