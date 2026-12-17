import type { CurrentUserResponse } from "../services/auth-api";

export function getPayoutProfile(profile: CurrentUserResponse) {
  return {
    shopName: profile.shop?.name?.trim() || "",
    ownerName: profile.name.trim(),
    phone: profile.shop?.phone?.trim() || profile.phone?.trim() || "",
    email: profile.shop?.email?.trim() || profile.email?.trim() || "",
  };
}

export function validateManualPayout(
  profile: ReturnType<typeof getPayoutProfile>,
  upiId: string,
  accountName: string,
) {
  if (!profile.shopName) return "Set up your shop before submitting payment details.";
  if (!profile.ownerName || !profile.phone) {
    return "Add your owner name and mobile number in your profile before submitting.";
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-zA-Z][a-zA-Z0-9.-]+$/.test(upiId.trim()) || upiId.trim().length > 120) {
    return "Enter a valid UPI ID.";
  }
  const nameLength = accountName.trim().length;
  if (nameLength < 2 || nameLength > 120) {
    return "Enter the UPI ID holder name (2 to 120 characters).";
  }
  return null;
}
