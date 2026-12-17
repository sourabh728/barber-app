import { isAxiosError } from "axios";
import { api } from "@/services/api";

export type PayoutReviewStatus = "NOT_SUBMITTED" | "IN_REVIEW" | "APPROVED" | "REJECTED";
export type PayoutMethod = {
  accountName: string | null;
  upiId: string | null;
  status: PayoutReviewStatus;
  revision: number;
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
};
export type PayoutReview = PayoutMethod & {
  id: string;
  owner: {
    name: string;
    email: string;
    phone?: string | null;
    shops: { name: string; phone?: string | null; email?: string | null }[];
  };
};

export async function fetchMyPayoutMethod() {
  return (await api.get<PayoutMethod>("/payout-methods/me")).data;
}

export async function submitPayoutMethod(accountName: string, upiId: string) {
  return (await api.put<PayoutMethod>("/payout-methods/me", { accountName, upiId })).data;
}

export async function fetchPayoutReviews() {
  return (await api.get<PayoutReview[]>("/payout-methods/reviews")).data;
}

export async function reviewPayoutMethod(
  id: string,
  revision: number,
  decision: "APPROVED" | "REJECTED",
  reason?: string,
) {
  await api.patch(`/payout-methods/reviews/${encodeURIComponent(id)}`, {
    revision,
    decision,
    ...(reason ? { reason } : {}),
  });
}

export function getPayoutMethodError(error: unknown) {
  if (!isAxiosError(error)) return "Something went wrong. Please try again.";
  if (!error.response) return "Unable to reach the server. Check your connection.";
  const data = error.response.data as { message?: unknown } | undefined;
  if (typeof data?.message === "string") return data.message;
  if (Array.isArray(data?.message)) return data.message.join(" ");
  return "Could not update payment details. Please try again.";
}
