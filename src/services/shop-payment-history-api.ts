import { isAxiosError } from "axios";
import { api } from "./api";
import type { AppointmentStatus } from "./shop-appointments-api";

export type ShopPaymentHistory = {
  page: number;
  hasMore: boolean;
  bookings: {
    id: string;
    customerName: string;
    serviceName: string;
    amountPaise: number | null;
    status: AppointmentStatus;
    createdAt: string;
    date: string;
    startTime: string;
    endTime: string;
    settlementStatus: "SETTLED" | "UNSETTLED" | "ROUTE_PROCESSED" | "REVIEW" | "NOT_DUE";
  }[];
};

export async function fetchMyPaymentHistory(page: number) {
  const response = await api.get<ShopPaymentHistory>("/shops/me/payment-history", {
    params: { page },
  });
  return response.data;
}

export function getPaymentHistoryError(error: unknown) {
  if (isAxiosError(error) && !error.response) {
    return "Unable to reach the server. Check your connection and try again.";
  }
  return "Could not load payment history. Please try again.";
}
