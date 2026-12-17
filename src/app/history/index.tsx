import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import React, { useCallback, useState , useMemo} from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { AppColors } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useForegroundPolling } from "@/hooks/use-booking-status-polling";

import {
  fetchMyBookings,
  getCustomerBookingErrorMessage,
  type CustomerBooking,
} from "@/services/customer-bookings-api";
import type { AppointmentStatus } from "@/services/shop-appointments-api";

function toDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateKey(dateKey: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function formatBookingDate(dateKey: string) {
  const formatted = parseDateKey(dateKey).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  if (dateKey === toDateKey(new Date())) {
    return `Today, ${formatted}`;
  }
  return formatted;
}

function formatTime12h(time24: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(time24);
  if (!match) return time24;
  let hour = Number(match[1]);
  const minute = match[2];
  const suffix = hour >= 12 ? "PM" : "AM";
  hour = hour % 12;
  if (hour === 0) hour = 12;
  return `${hour}:${minute} ${suffix}`;
}

function statusMeta(status: AppointmentStatus, mutedColor: string) {
  switch (status) {
    case "PENDING":
      return { label: "Waiting for approval", color: "#FBBF24" };
    case "CONFIRMED":
      return { label: "Approved", color: "#60A5FA" };
    case "IN_PROGRESS":
      return { label: "In Progress", color: "#4ADE80" };
    case "COMPLETED":
      return { label: "Completed", color: mutedColor };
    case "CANCELLED":
      return { label: "Cancelled", color: "#F87171" };
    case "REJECTED":
      return { label: "Rejected", color: "#F87171" };
    default:
      return { label: status, color: mutedColor };
  }
}

function formatInr(amount: number) {
  return `₹${amount.toLocaleString("en-IN")}`;
}

export default function CustomerHistoryScreen() {
  const router = useRouter();
  const colors = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [bookings, setBookings] = useState<CustomerBooking[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [pollError, setPollError] = useState("");

  const refreshBookings = useCallback(
    (signal: AbortSignal) => fetchMyBookings(undefined, signal),
    [],
  );
  const onBookingsUpdate = useCallback((list: CustomerBooking[]) => {
    setBookings(list);
    setPollError("");
  }, []);
  const onPollingError = useCallback((error: unknown) => {
    setPollError(
      `Could not refresh booking status: ${getCustomerBookingErrorMessage(error)} Retrying automatically.`,
    );
  }, []);

  const loadBookings = useCallback(async () => {
    setErrorMessage("");
    setIsLoading(true);

    try {
      const list = await fetchMyBookings();
      setBookings(list);
    } catch (error) {
      setErrorMessage(getCustomerBookingErrorMessage(error));
      setBookings([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadBookings();
    }, [loadBookings]),
  );

  useForegroundPolling(
    !isLoading && !errorMessage && bookings.length > 0,
    refreshBookings,
    onBookingsUpdate,
    onPollingError,
  );

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <LinearGradient
          colors={[colors.backgroundCard, colors.background]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.card}
        >
          <View style={styles.headerRow}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.push("/(tabs)/profile")}
              accessibilityRole="button"
              accessibilityLabel="Back to profile"
            >
              <Ionicons name="arrow-back" size={20} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.heading}>My Bookings</Text>
            <View style={styles.headerSpacer} />
          </View>

          {isLoading ? (
            <ActivityIndicator color="#F97316" style={styles.loader} />
          ) : errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => {
                  void loadBookings();
                }}
                accessibilityRole="button"
                accessibilityLabel="Retry loading bookings"
              >
                <Text style={styles.retryButtonText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : bookings.length === 0 ? (
            <Text style={styles.emptyText}>No bookings yet</Text>
          ) : (
            <>
              {pollError ? (
                <Text style={styles.errorText} accessibilityLiveRegion="polite">
                  {pollError}
                </Text>
              ) : null}
              <Text style={styles.subtitle}>
                {bookings.length}{" "}
                {bookings.length === 1 ? "booking" : "bookings"} so far
              </Text>
              <Text style={styles.hint}>
                Tap a request to see full details and status.
              </Text>

              {bookings.map((booking) => {
                const meta = booking.status === "CONFIRMED" && booking.arrivedAt
                  ? { label: "Checked in", color: "#4ADE80" }
                  : statusMeta(booking.status, colors.textSecondary);
                return (
                  <TouchableOpacity
                    key={booking.id}
                    style={styles.bookingRow}
                    activeOpacity={0.85}
                    onPress={() =>
                      router.push({
                        pathname: "/history/[id]",
                        params: { id: booking.id },
                      })
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`Open details for ${booking.shopName}`}
                  >
                    <View style={styles.bookingTop}>
                      <Text style={styles.dateText}>
                        {formatBookingDate(booking.date)}
                      </Text>
                      <Ionicons
                        name="chevron-forward"
                        size={18}
                        color="#8B8BA7"
                      />
                    </View>

                    <Text style={styles.detailLine}>
                      <Text style={styles.detailIcon}>🕐 </Text>
                      {formatTime12h(booking.startTime)} -{" "}
                      {formatTime12h(booking.endTime)}
                    </Text>
                    <Text style={styles.detailLine}>
                      <Text style={styles.detailIcon}>🏪 </Text>
                      {booking.shopName}
                    </Text>
                    <Text style={styles.detailLine}>
                      <Text style={styles.detailIcon}>✂️ </Text>
                      {booking.serviceName}
                    </Text>
                    <Text style={styles.detailLine}>
                      <Text style={styles.detailIcon}>💈 </Text>
                      {booking.staffName ?? "Any Available"}
                    </Text>

                    <View style={styles.metaRow}>
                      <Text style={styles.priceText}>
                        💵 {formatInr(booking.priceInr)}
                      </Text>
                      <Text style={styles.metaDivider}>|</Text>
                      <View style={styles.statusInline}>
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: meta.color },
                          ]}
                        />
                        <Text
                          style={[styles.statusValue, { color: meta.color }]}
                        >
                          {meta.label}
                        </Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </>
          )}
        </LinearGradient>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },

  scrollContent: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    paddingBottom: 32,
  },

  card: {
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 24,
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 20,
  },

  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },

  headerSpacer: {
    width: 40,
  },

  heading: {
    color: colors.text,
    fontSize: 20,
    fontWeight: "700",
  },

  subtitle: {
    color: colors.textSecondary,
    fontSize: 14,
    marginBottom: 4,
  },

  hint: {
    color: colors.textSecondary,
    fontSize: 13,
    marginBottom: 8,
  },

  loader: {
    marginTop: 32,
    marginBottom: 16,
  },

  emptyText: {
    color: colors.textSecondary,
    fontSize: 15,
    lineHeight: 22,
    marginTop: 8,
  },

  errorBox: {
    marginTop: 8,
  },

  errorText: {
    color: "#F87171",
    fontSize: 14,
    marginTop: 8,
  },

  retryButton: {
    marginTop: 12,
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },

  retryButtonText: {
    color: colors.text,
    fontWeight: "600",
  },

  bookingRow: {
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },

  bookingTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
    gap: 8,
  },

  dateText: {
    color: colors.text,
    fontSize: 16,
    fontWeight: "700",
    flex: 1,
  },

  detailLine: {
    color: colors.textSecondary,
    fontSize: 14,
    marginTop: 4,
  },

  detailIcon: {
    color: colors.textSecondary,
  },

  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },

  priceText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "600",
  },

  metaDivider: {
    color: "#4B4B63",
  },

  statusInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },

  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  statusValue: {
    fontSize: 13,
    fontWeight: "700",
  },
});
}
