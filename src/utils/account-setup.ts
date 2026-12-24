type AccountDetails = {
  name: string;
  email: string;
  phone: string | null;
  hasPassword: boolean;
};

export function accountSetupMessage(profile: AccountDetails): string | null {
  if (!profile.name?.trim() || !profile.email?.trim()) {
    return "Complete your basic account details.";
  }
  const missingPhone = !profile.phone?.trim();
  if (missingPhone && !profile.hasPassword) {
    return "Add your mobile number and set a password.";
  }
  if (missingPhone) return "Add your mobile number.";
  if (!profile.hasPassword) return "Set a password.";
  return null;
}

export function customerSetupPercent(profile: AccountDetails): number {
  return (
    (profile.name?.trim() ? 25 : 0) +
    (profile.email?.trim() ? 25 : 0) +
    (profile.phone?.trim() ? 25 : 0) +
    (profile.hasPassword ? 25 : 0)
  );
}

export function barberSetupPercent(
  profile: AccountDetails,
  shopPercent: number,
): number {
  return Math.round(shopPercent * 0.8) + customerSetupPercent(profile) / 5;
}
