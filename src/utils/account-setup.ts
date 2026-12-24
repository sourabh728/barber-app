export function accountSetupMessage(profile: {
  phone: string | null;
  hasPassword: boolean;
}): string | null {
  const missingPhone = !profile.phone?.trim();
  if (missingPhone && !profile.hasPassword) {
    return "Add your mobile number and set a password.";
  }
  if (missingPhone) return "Add your mobile number.";
  if (!profile.hasPassword) return "Set a password.";
  return null;
}
