import { isAxiosError } from "axios";

import { api } from "@/services/api";
import type { PaymentMode } from "@/services/public-settings-api";

export type AdminSettings = {
  id: string;
  maintenanceEnabled: boolean;
  maintenanceMessage: string;
  maintenanceUntil: string | null;
  paymentMode: PaymentMode;
  bookingFeeInr: number;
  payoutAccountName: string | null;
  payoutUpiId: string | null;
  payoutBankName: string | null;
  payoutAccountNumber: string | null;
  payoutIfsc: string | null;
  updatedAt: string;
};

export type AdminShopRow = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  address?: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone?: string | null;
  bookings: number;
  staff: number;
  totalPoints: number;
  basePoints?: number;
  punctualityPoints?: number;
  scoredBookings: number;
};

export type AdminShopDetail = {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  address: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  owner: {
    id: string;
    name: string;
    email: string;
    phone: string | null;
  } | null;
  openTime: string;
  closeTime: string;
  lunchStart: string;
  lunchEnd: string;
  barberCount: number;
  holidayDates: string[];
  staff: {
    id: string;
    name: string;
    title: string;
    phone: string;
    status: string;
    leaveReturnDate: string | null;
    awayUntil: string | null;
    createdAt: string;
    updatedAt: string;
  }[];
  services: {
    id: string;
    name: string;
    priceInr: number;
    durationMin: number;
    active: boolean;
    sortOrder: number;
  }[];
  bookings: number;
  totalPoints: number;
  basePoints: number;
  punctualityPoints: number;
  scoredBookings: number;
  createdAt: string;
  updatedAt: string;
};

export type AdminCustomerBooking = {
  id: string;
  status: string;
  serviceName: string;
  priceInr: number;
  date: string;
  startTime: string;
  createdAt: string;
  shopName: string;
  shopId: string;
};

export type AdminCustomerDetail = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  address: string | null;
  createdAt: string;
  updatedAt: string;
  bookingCount: number;
  lastBookingAt: string | null;
  bookings: AdminCustomerBooking[];
};

export type AdminOverview = {
  shops: number;
  customers: number;
  barbers: number;
  bookings: {
    total: number;
    byStatus: Record<string, number>;
  };
  points: {
    scoredBookings: number;
    totalPoints: number;
    totalBasePoints: number;
    totalPunctualityPoints: number;
    averageBookingScore: number;
    averagePunctuality: number;
  };
  shopList: AdminShopRow[];
  shopDirectory: AdminShopDetail[];
  customerDirectory: AdminCustomerDetail[];
  shopPointsLeaderboard: {
    rank: number;
    id: string;
    name: string;
    city: string | null;
    totalPoints: number;
    scoredBookings: number;
    bookings: number;
  }[];
  recentActivity: {
    id: string;
    status: string;
    serviceName: string;
    customerName: string;
    shopName: string;
    shopId: string;
    date: string;
    startTime: string;
    bookingScore: number | null;
    arrivedAt: string | null;
    actualStartAt: string | null;
    createdAt: string;
  }[];
  paymentModes: PaymentMode[];
  statuses: string[];
};

export type AdminAlert = {
  id: string;
  type: string;
  level: string;
  source: string;
  title: string;
  message: string;
  route: string | null;
  userId: string | null;
  active: boolean;
  createdAt: string;
  acknowledgedAt: string | null;
};

export type AdminBookingsReport = {
  from: string;
  to: string;
  paymentMode: PaymentMode;
  bookingFeeInr: number;
  totals: {
    bookings: number;
    byStatus: Record<string, number>;
    paymentTotalInr: number;
    estimatedOnlineFeesInr: number;
    points: number;
    shopsWithBookings: number;
  };
  shops: {
    shopId: string;
    shopName: string;
    city: string;
    state: string;
    bookings: number;
    byStatus: Record<string, number>;
    paymentTotalInr: number;
    points: number;
    scoredBookings: number;
  }[];
};

export type UpdateAdminSettingsInput = {
  maintenanceEnabled?: boolean;
  maintenanceMessage?: string;
  maintenanceUntil?: string | null;
  paymentMode?: PaymentMode;
  bookingFeeInr?: number;
  payoutAccountName?: string | null;
  payoutUpiId?: string | null;
  payoutBankName?: string | null;
  payoutAccountNumber?: string | null;
  payoutIfsc?: string | null;
};

export async function fetchAdminOverview() {
  const response = await api.get<AdminOverview>("/admin/overview");
  return response.data;
}

export type AdminBarber = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  shops: { id: string; name: string }[];
};

export async function fetchAdminBarbers() {
  const response = await api.get<AdminBarber[]>("/admin/barbers");
  return response.data;
}

export async function deleteAdminAccount(id: string) {
  await api.delete(`/admin/accounts/${encodeURIComponent(id)}`);
}

export async function fetchAdminAlerts() {
  const response = await api.get<AdminAlert[]>("/admin/alerts");
  return response.data;
}

export async function acknowledgeAdminAlert(id: string) {
  const response = await api.patch<AdminAlert>(`/admin/alerts/${id}/acknowledge`);
  return response.data;
}

export async function reportAdminAlert(input: {
  type?: string;
  level?: string;
  source?: string;
  title?: string;
  message?: string;
  route?: string | null;
  userId?: string | null;
}) {
  const response = await api.post<AdminAlert>("/admin/alerts", input);
  return response.data;
}

export async function fetchAdminBookingsReport(from: string, to: string) {
  const response = await api.get<AdminBookingsReport>("/admin/bookings-report", {
    params: { from, to },
  });
  return response.data;
}

export async function fetchAdminSettings() {
  const response = await api.get<AdminSettings>("/admin/settings");
  return response.data;
}

export async function updateAdminSettings(input: UpdateAdminSettingsInput) {
  const response = await api.patch<AdminSettings>("/admin/settings", input);
  return response.data;
}

export type AdminQrCode = {
  id: string;
  name: string;
  qrPayload: string;
  claimed: boolean;
  shopName: string | null;
  claimedAt: string | null;
  createdAt: string;
};

export async function fetchAdminQrCodes() {
  const response = await api.get<AdminQrCode[]>("/admin/qr-codes");
  return response.data;
}

export async function createAdminQrCode(name: string) {
  const response = await api.post<AdminQrCode>("/admin/qr-codes", { name });
  return response.data;
}

export async function deleteAdminQrCode(id: string) {
  await api.delete(`/admin/qr-codes/${id}`);
}

export function getAdminErrorMessage(
  error: unknown,
  fallback = "Something went wrong.",
) {
  if (isAxiosError(error)) {
    const data = error.response?.data as
      | { message?: string | string[] }
      | undefined;
    if (Array.isArray(data?.message)) {
      return data.message.join(" ");
    }
    if (typeof data?.message === "string" && data.message.trim()) {
      return data.message;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}
