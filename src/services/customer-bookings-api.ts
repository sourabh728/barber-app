import { api } from "./api";
import { isAxiosError } from "axios";

import type { PaymentBreakdown } from "./payment-breakdown";
import type { AppointmentStatus } from "./shop-appointments-api";

export type CustomerBooking = {
  id: string;
  shopId: string;
  shopName: string;
  customerName: string;
  customerPhone: string | null;
  serviceName: string;
  staffId: string | null;
  staffName: string | null;
  priceInr: number;
  status: AppointmentStatus;
  paymentStatus: "NOT_REQUIRED" | "PENDING" | "PAID";
  paymentAwaitingCapture?: boolean;
  date: string;
  startTime: string;
  endTime: string;
  isWalkIn: boolean;
  /** Slot suggested by the barber, waiting for the customer's answer. */
  proposedDate?: string | null;
  proposedStartTime?: string | null;
  cancelReason?: string | null;
  approvalRemainingMs?: number | null;
  proposedEndTime?: string | null;
  /** ISO timestamp when customer checked in via shop QR */
  arrivedAt?: string | null;
  /** ISO timestamp when barber started service via customer QR */
  actualStartAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CustomerBookingStats = {
  completedBookings: number;
  totalBookings: number;
  /** Sum of booking scores earned on timed/completed visits. */
  totalPoints: number;
  scoredBookings: number;
};

export async function fetchMyBookings(
  params?: { status?: AppointmentStatus },
  signal?: AbortSignal,
) {
  const response = await api.get<CustomerBooking[]>(
    "/customers/me/appointments",
    { params, signal },
  );
  return response.data;
}

export async function fetchMyBooking(appointmentId: string, signal?: AbortSignal) {
  const response = await api.get<CustomerBooking>(
    `/customers/me/appointments/${appointmentId}`,
    { signal },
  );
  return response.data;
}

export async function fetchMyBookingStats() {
  const response = await api.get<CustomerBookingStats>("/customers/me/stats");
  return response.data;
}

export type CreateCustomerBookingPayload = {
  cancellationPolicyVersion?: string;
  serviceName: string;
  serviceIds: string[];
  /** Omit / null = Any available barber. */
  staffId?: string | null;
  priceInr: number;
  date: string;
  startTime: string;
  endTime: string;
  /**
   * Guest name when booking another chair at the same time as an approved
   * booking. Stored as `{accountHolder} ({guest})`.
   */
  onBehalfOfName?: string;
};

/** True when two HH:mm intervals overlap. */
export function timesOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
) {
  return startA < endB && startB < endA;
}

export function findOverlappingApprovedBooking(
  bookings: CustomerBooking[],
  date: string,
  startTime: string,
  endTime: string,
) {
  return (
    bookings.find(
      (booking) =>
        (booking.status === "CONFIRMED" || booking.status === "IN_PROGRESS") &&
        booking.date === date &&
        timesOverlap(startTime, endTime, booking.startTime, booking.endTime),
    ) ?? null
  );
}

export async function createCustomerBooking(
  shopId: string,
  payload: CreateCustomerBookingPayload,
) {
  const response = await api.post<CustomerBooking>(
    `/shops/${shopId}/appointments`,
    payload,
  );
  return response.data;
}

export type CancellationQuote = {
  policyVersion: string | null;
  paid: boolean;
  quote: {
    penaltyPercent: number;
    advancePaise: number;
    feesPaise: number;
    refundPaise: number;
    barberPaise: number;
    platformPaise: number;
  } | null;
};

export async function fetchCancellationQuote(appointmentId: string) {
  const response = await api.get<CancellationQuote>(
    `/customers/me/appointments/${appointmentId}/cancellation-quote`,
  );
  return response.data;
}

export async function cancelMyBooking(appointmentId: string, quote?: CancellationQuote["quote"]) {
  const response = await api.patch<CustomerBooking>(
    `/customers/me/appointments/${appointmentId}/cancel`,
    quote ? {
      expectedPenaltyPercent: quote.penaltyPercent,
      expectedAdvancePaise: quote.advancePaise,
      expectedFeesPaise: quote.feesPaise,
      expectedRefundPaise: quote.refundPaise,
    } : {},
  );
  return response.data;
}

export type AppointmentPaymentOrder = {
  keyId: string;
  orderId: string;
  amount: number;
  currency: "INR";
  description: string;
  breakdown: PaymentBreakdown | null;
  prefill: {
    name?: string;
    email?: string;
    contact?: string;
  };
};

export type AppointmentPaymentQuote = {
  paymentStatus: "NOT_REQUIRED" | "PENDING" | "PAID";
  breakdown: PaymentBreakdown;
};

export async function fetchAppointmentPaymentQuote(
  appointmentId: string,
  signal?: AbortSignal,
) {
  const response = await api.get<AppointmentPaymentQuote>(
    `/customers/me/appointments/${appointmentId}/payment/quote`,
    { signal },
  );
  return response.data;
}

export async function createAppointmentPaymentOrder(appointmentId: string) {
  const response = await api.post<AppointmentPaymentOrder>(
    `/customers/me/appointments/${appointmentId}/payment/order`,
  );
  return response.data;
}

export async function verifyAppointmentPayment(
  appointmentId: string,
  payment: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  },
) {
  const response = await api.post<{ paymentStatus: "PAID" }>(
    `/customers/me/appointments/${appointmentId}/payment/verify`,
    payment,
  );
  return response.data;
}

export async function refreshAppointmentPaymentStatus(
  appointmentId: string,
  signal?: AbortSignal,
) {
  const response = await api.get<{ paymentStatus: "PENDING" | "PAID" }>(
    `/customers/me/appointments/${appointmentId}/payment/status`,
    { signal },
  );
  return response.data;
}

export async function respondToSlotSuggestion(
  appointmentId: string,
  accept: boolean,
) {
  const response = await api.patch<CustomerBooking>(
    `/shops/customer-appointments/${appointmentId}/slot-response`,
    { accept },
  );
  return response.data;
}

const ACTIVE_BOOKING_STATUSES: AppointmentStatus[] = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
];

/** Max concurrent customer bookings (pending + confirmed + in progress). */
export const MAX_ACTIVE_CUSTOMER_BOOKINGS = 2;

export type CustomerBookingLimit = {
  canBook: boolean;
  reason: string | null;
  pendingCount: number;
  activeCount: number;
};

export function evaluateCustomerBookingLimit(
  bookings: CustomerBooking[],
): CustomerBookingLimit {
  const pendingCount = bookings.filter(
    (booking) => booking.status === "PENDING",
  ).length;
  const activeCount = bookings.filter((booking) =>
    ACTIVE_BOOKING_STATUSES.includes(booking.status),
  ).length;

  if (pendingCount > 0) {
    return {
      canBook: false,
      reason:
        "You already have a pending booking request. Wait for the shop to respond, or cancel it in History, before booking again.",
      pendingCount,
      activeCount,
    };
  }

  if (activeCount >= MAX_ACTIVE_CUSTOMER_BOOKINGS) {
    return {
      canBook: false,
      reason:
        "You can have at most 2 active bookings. Cancel or complete one in History before booking again.",
      pendingCount,
      activeCount,
    };
  }

  return {
    canBook: true,
    reason: null,
    pendingCount,
    activeCount,
  };
}

export async function fetchCustomerBookingLimit(): Promise<CustomerBookingLimit> {
  const bookings = await fetchMyBookings();
  return evaluateCustomerBookingLimit(bookings);
}

function messageFromResponseData(data: unknown, fallback: string) {
  const message = (data as { message?: unknown } | undefined)?.message;

  if (typeof message === "string" && message.trim()) {
    return message;
  }

  if (
    Array.isArray(message) &&
    message.every((item) => typeof item === "string")
  ) {
    const joined = message.filter(Boolean).join(" ");
    return joined || fallback;
  }

  return fallback;
}

export function getCustomerBookingErrorMessage(error: unknown) {
  if (!isAxiosError(error)) {
    return "Something went wrong. Please try again.";
  }

  if (!error.response) {
    return "Unable to reach the server. Check your connection and try again.";
  }

  if (error.response.status === 401) {
    return messageFromResponseData(
      error.response.data,
      "Your session expired. Please sign in again.",
    );
  }

  if (error.response.status === 404) {
    return messageFromResponseData(
      error.response.data,
      "Your account could not be found.",
    );
  }

  if (error.response.status === 409) {
    const raw = messageFromResponseData(
      error.response.data,
      "This time slot is already booked for that barber.",
    );
    if (raw.startsWith("SAME_TIME_APPROVED:")) {
      return "You already have an approved booking at this time. You can book another chair for someone else.";
    }
    return raw;
  }

  if (error.response.status === 400) {
    return messageFromResponseData(
      error.response.data,
      "Check the booking details and try again.",
    );
  }

  return messageFromResponseData(
    error.response.data,
    "Could not load your bookings. Please try again.",
  );
}
