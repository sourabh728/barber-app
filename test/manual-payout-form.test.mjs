import assert from "node:assert/strict";
import test from "node:test";

import { getPayoutProfile, validateManualPayout } from "../src/utils/manual-payout-form.ts";

test("prefills shop and owner details, with profile contact as fallback", () => {
  const profile = {
    name: " Owner ",
    phone: "9999999999",
    email: "owner@example.com",
    shop: { name: " Shop ", phone: "8888888888", email: null },
  };
  assert.deepEqual(getPayoutProfile(profile), {
    shopName: "Shop",
    ownerName: "Owner",
    phone: "8888888888",
    email: "owner@example.com",
  });
  assert.equal(getPayoutProfile({ ...profile, shop: null }).shopName, "");
  assert.equal(getPayoutProfile({ ...profile, shop: { ...profile.shop, phone: null } }).phone, "9999999999");
});

test("requires shop, owner, phone and valid UPI details but not email", () => {
  const profile = { shopName: "Shop", ownerName: "Owner", phone: "9999999999", email: "" };
  assert.equal(validateManualPayout(profile, " owner@upi ", " Owner "), null);
  assert.match(validateManualPayout({ ...profile, shopName: "" }, "owner@upi", "Owner"), /shop/i);
  assert.match(validateManualPayout({ ...profile, phone: "" }, "owner@upi", "Owner"), /mobile/i);
  assert.match(validateManualPayout(profile, "invalid", "Owner"), /UPI ID/);
  assert.match(validateManualPayout(profile, "owner@upi", " "), /holder/);
});
