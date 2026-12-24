import assert from "node:assert/strict";
import { test } from "node:test";

import {
  accountSetupMessage,
  barberSetupPercent,
  customerSetupPercent,
} from "../src/utils/account-setup.ts";

const identity = { name: "Customer", email: "customer@example.test" };

test("prompts only for account details that are missing", () => {
  assert.equal(
    accountSetupMessage({ ...identity, phone: null, hasPassword: false }),
    "Add your mobile number and set a password.",
  );
  assert.equal(
    accountSetupMessage({ ...identity, phone: " ", hasPassword: true }),
    "Add your mobile number.",
  );
  assert.equal(
    accountSetupMessage({
      ...identity,
      phone: "9876543210",
      hasPassword: false,
    }),
    "Set a password.",
  );
  assert.equal(
    accountSetupMessage({
      ...identity,
      phone: "9876543210",
      hasPassword: true,
    }),
    null,
  );
});

test("customer progress counts name, email, mobile and password independently", () => {
  assert.equal(
    customerSetupPercent({
      name: "",
      email: "",
      phone: null,
      hasPassword: false,
    }),
    0,
  );
  assert.equal(
    customerSetupPercent({ ...identity, phone: null, hasPassword: false }),
    50,
  );
  assert.equal(
    customerSetupPercent({
      ...identity,
      phone: "9876543210",
      hasPassword: false,
    }),
    75,
  );
  assert.equal(
    customerSetupPercent({ ...identity, phone: null, hasPassword: true }),
    75,
  );
  assert.equal(
    customerSetupPercent({
      ...identity,
      phone: "9876543210",
      hasPassword: true,
    }),
    100,
  );
});

test("barber progress includes account details and existing shop checklist", () => {
  assert.equal(
    barberSetupPercent({ ...identity, phone: null, hasPassword: false }, 0),
    10,
  );
  assert.equal(
    barberSetupPercent(
      { ...identity, phone: "9876543210", hasPassword: false },
      0,
    ),
    15,
  );
  assert.equal(
    barberSetupPercent(
      { ...identity, phone: "9876543210", hasPassword: true },
      0,
    ),
    20,
  );
  assert.equal(
    barberSetupPercent(
      { ...identity, phone: "9876543210", hasPassword: true },
      20,
    ),
    36,
  );
  assert.equal(
    barberSetupPercent({ ...identity, phone: null, hasPassword: false }, 100),
    90,
  );
  assert.equal(
    barberSetupPercent(
      { ...identity, phone: "9876543210", hasPassword: true },
      100,
    ),
    100,
  );
});
