import { api } from "@/services/api";

export const businessTypes = [
  "individual", "proprietorship", "partnership", "llp", "private_limited",
  "public_limited", "trust", "society", "ngo", "other", "not_yet_registered",
  "educational_institutes",
] as const;
export type BusinessType = (typeof businessTypes)[number];
export type RouteAccountDetails = {
  legalBusinessName: string;
  businessType: BusinessType;
  email: string;
  phone: string;
  beneficiaryName: string;
  upiId: string;
  pan?: string;
  gst?: string;
  cin?: string;
  tncAccepted: boolean;
};
export type RouteAccount = {
  id: string;
  revision: number;
  state: string;
  razorpayAccountId: string | null;
  activationStatus: string | null;
  verificationStatus: string | null;
  rejectionReason: string | null;
  details: RouteAccountDetails;
  owner?: { name: string; email: string; shops: { name: string }[] };
};

export async function fetchMyRouteAccount() {
  return (await api.get<RouteAccount | null>("/route-accounts/me")).data;
}

export async function submitRouteAccount(details: RouteAccountDetails) {
  return (await api.put<RouteAccount>("/route-accounts/me", details)).data;
}

export async function fetchRouteAccounts() {
  return (await api.get<RouteAccount[]>("/route-accounts/reviews")).data;
}

export async function routeAccountAction(
  account: RouteAccount,
  action: "create" | "confirm-name" | "reject" | "refresh",
  reason?: string,
) {
  await api.post(`/route-accounts/${encodeURIComponent(account.id)}/${action}`, {
    revision: account.revision,
    ...(action === "confirm-name" ? { nameMatched: true } : {}),
    ...(action === "reject" ? { reason } : {}),
  });
}
