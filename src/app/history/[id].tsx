import { Ionicons } from "@expo/vector-icons";
import { isAxiosError } from "axios";
import { LinearGradient } from "expo-linear-gradient";
import {
    useFocusEffect,
    useLocalSearchParams,
    useRouter,
} from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { AppColors } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useBookingStatusPolling, useForegroundPolling } from "@/hooks/use-booking-status-polling";

import { BookingConfirmedCard } from "@/components/booking-confirmed-card";
import { BookingRejectedCard } from "@/components/booking-rejected-card";
import { CancelBookingDialog } from "@/components/cancel-booking-dialog";
import {
    cancelMyBooking,
    createAppointmentPaymentOrder,
    fetchAppointmentPaymentQuote,
    fetchCancellationQuote,
    fetchMyBooking,
    getCustomerBookingErrorMessage,
    refreshAppointmentPaymentStatus,
    respondToSlotSuggestion,
    verifyAppointmentPayment,
    type CustomerBooking,
    type CancellationQuote,
} from "@/services/customer-bookings-api";
import { formatPaise, type PaymentBreakdown } from "@/services/payment-breakdown";
import {
    fetchPublicSettings,
    formatPaymentLabel,
    type PublicAppSettings,
} from "@/services/public-settings-api";
import { openAppointmentCheckout } from "@/services/razorpay-checkout";
import type { AppointmentStatus } from "@/services/shop-appointments-api";
import {
    fetchBookingVerification,
    getVerificationErrorMessage,
    issueServiceStartQr,
    type BookingVerification,
    type ServiceStartQrResponse,
} from "@/services/verification-api";
import { showAppAlert } from "@/utils/app-alert";
import { approvalSecondsRemaining } from "@/utils/approval-countdown";
import QRCode from "react-native-qrcode-svg";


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
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  if (dateKey === toDateKey(new Date())) {
    return `Today · ${formatted}`;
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

function formatInr(amount: number) {
  return `₹${amount.toLocaleString("en-IN")}`;
}

function statusMeta(status: AppointmentStatus, mutedColor: string) {
  switch (status) {
    case "PENDING":
      return {
        label: "Waiting for approval",
        color: "#FBBF24",
        bannerTitle: "Your request has been sent",
        bannerBody:
          "Please wait while the shop reviews your booking. You’ll be notified when they accept or decline it.",
      };
    case "CONFIRMED":
      return {
        label: "Approved",
        color: "#60A5FA",
        bannerTitle: "Request approved",
        bannerBody:
          "Your request was approved. Please pay first to confirm your booking.",
      };
    case "IN_PROGRESS":
      return {
        label: "In Progress",
        color: "#4ADE80",
        bannerTitle: "Service in progress",
        bannerBody: "Your appointment is currently underway.",
      };
    case "COMPLETED":
      return {
        label: "Completed",
        color: mutedColor,
        bannerTitle: "Visit completed",
        bannerBody: "This booking has been completed.",
      };
    case "CANCELLED":
      return {
        label: "Cancelled",
        color: "#F87171",
        bannerTitle: "Booking cancelled",
        bannerBody: "This request is no longer active.",
      };
    case "REJECTED":
      return {
        label: "Rejected",
        color: "#F87171",
        bannerTitle: "Request declined",
        bannerBody:
          "The shop declined this request. Please raise a new request for another time or barber.",
      };
    default:
      return {
        label: status,
        color: mutedColor,
        bannerTitle: "Request details",
        bannerBody: "",
      };
  }
}

function DetailRow({
  icon,
  label,
  value,
  styles,
  accentColor,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  styles: Record<string, object>;
  accentColor: string;
}) {
  return (
    <View style={styles.detailRow}>
      <View style={styles.detailIconWrap}>
        <Ionicons name={icon} size={18} color={accentColor} />
      </View>
      <View style={styles.detailCopy}>
        <Text style={styles.detailLabel}>{label}</Text>
        <Text style={styles.detailValue}>{value}</Text>
      </View>
    </View>
  );
}

export default function BookingRequestDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const bookingId = Array.isArray(id) ? id[0] : id;
  const colors = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [booking, setBooking] = useState<CustomerBooking | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [paying, setPaying] = useState(false);
  const [confirmationNeededId, setConfirmationNeededId] = useState<string | null>(null);
  const [paymentRefreshError, setPaymentRefreshError] = useState("");
  const [responding, setResponding] = useState(false);
  const [cancelDialogVisible, setCancelDialogVisible] = useState(false);
  const [cancellationQuote, setCancellationQuote] = useState<CancellationQuote | null>(null);
  const [verification, setVerification] = useState<BookingVerification | null>(
    null,
  );
  const [paymentSettings, setPaymentSettings] =
    useState<PublicAppSettings | null>(null);
  const [serviceQr, setServiceQr] = useState<ServiceStartQrResponse | null>(
    null,
  );
  const [serviceQrLoading, setServiceQrLoading] = useState(false);
  const [pollError, setPollError] = useState("");
  const [paymentBreakdown, setPaymentBreakdown] =
    useState<PaymentBreakdown | null>(null);
  const [approvalDeadline, setApprovalDeadline] = useState<number | null>(null);
  const [approvalNow, setApprovalNow] = useState(Date.now);

  const paymentPending =
    booking?.paymentStatus !== "PAID" &&
    (Boolean(booking?.paymentAwaitingCapture) || confirmationNeededId === booking?.id);
  const needsOnlinePayment =
    Platform.OS === "android" &&
    booking?.status === "CONFIRMED" &&
    booking.paymentStatus !== "PAID" &&
    !paymentPending &&
    paymentSettings !== null &&
    paymentSettings.paymentMode !== "PAY_AT_SHOP";

  useEffect(() => {
    if (!needsOnlinePayment || !bookingId) return;

    const controller = new AbortController();
    fetchAppointmentPaymentQuote(bookingId, controller.signal)
      .then((quote) => setPaymentBreakdown(quote.breakdown))
      .catch(() => {
        if (!controller.signal.aborted) setPaymentBreakdown(null);
      });
    return () => controller.abort();
  }, [needsOnlinePayment, bookingId]);

  const onBookingUpdate = useCallback((data: CustomerBooking) => {
    setBooking((current) =>
      current && current.id === data.id && current.updatedAt > data.updatedAt
        ? current
        : data,
    );
    if (data.paymentStatus === "PAID") {
      setConfirmationNeededId(null);
      setPaymentRefreshError("");
    }
    if (typeof data.approvalRemainingMs === "number") {
      const now = Date.now();
      setApprovalNow(now);
      setApprovalDeadline(now + data.approvalRemainingMs);
    } else {
      setApprovalDeadline(null);
    }
    setPollError("");
  }, []);

  const onPollingError = useCallback((error: unknown) => {
    setPollError(
      `Could not refresh booking status: ${getCustomerBookingErrorMessage(error)} Retrying automatically.`,
    );
  }, []);

  const refreshPayment = useCallback((signal: AbortSignal) => {
    if (!bookingId) throw new Error("Booking ID is required.");
    return refreshAppointmentPaymentStatus(bookingId, signal);
  }, [bookingId]);

  const onPaymentRefresh = useCallback((result: { paymentStatus: "PENDING" | "PAID" }) => {
    setPaymentRefreshError("");
    if (result.paymentStatus === "PAID") {
      setConfirmationNeededId(null);
      setBooking((current) => current
        ? { ...current, paymentStatus: "PAID", paymentAwaitingCapture: false }
        : current);
    }
  }, []);

  const onPaymentRefreshError = useCallback((error: unknown) => {
    setPaymentRefreshError(
      `Could not confirm payment: ${getCustomerBookingErrorMessage(error)} Do not pay again; contact support if this continues.`,
    );
  }, []);

  const loadBooking = useCallback(async () => {
    if (!bookingId) {
      setErrorMessage("Request not found.");
      setBooking(null);
      setIsLoading(false);
      return;
    }

    setErrorMessage("");
    setIsLoading(true);
    try {
      const data = await fetchMyBooking(bookingId);
      setBooking(data);
      if (typeof data.approvalRemainingMs === "number") {
        const now = Date.now();
        setApprovalNow(now);
        setApprovalDeadline(now + data.approvalRemainingMs);
      } else {
        setApprovalDeadline(null);
      }
      setIsLoading(false);
      try {
        const [v, pay] = await Promise.all([
          fetchBookingVerification(bookingId),
          fetchPublicSettings(),
        ]);
        setVerification(v);
        setPaymentSettings(pay);
      } catch {
        setVerification(null);
        try {
          setPaymentSettings(await fetchPublicSettings());
        } catch {
          setPaymentSettings(null);
        }
      }
    } catch (error) {
      setBooking(null);
      setErrorMessage(getCustomerBookingErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, [bookingId]);

  useFocusEffect(
    useCallback(() => {
      void loadBooking();
    }, [loadBooking]),
  );

  useBookingStatusPolling(
    bookingId,
    Boolean(booking && !isLoading && !cancelling && !responding && !paying),
    onBookingUpdate,
    onPollingError,
  );

  useEffect(() => {
    if (approvalDeadline === null) return;
    const timer = setInterval(() => setApprovalNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [approvalDeadline]);

  useForegroundPolling(
    Boolean(bookingId && paymentPending && !paying),
    refreshPayment,
    onPaymentRefresh,
    onPaymentRefreshError,
  );

  const runCancel = async () => {
    if (!booking || cancelling) return;
    setCancelling(true);
    try {
      const updated = await cancelMyBooking(booking.id, cancellationQuote?.quote);
      setBooking(updated);
      setCancelDialogVisible(false);
      if (booking.paymentStatus === "PAID") {
        showAppAlert(
          "Booking cancelled",
          cancellationQuote?.quote
            ? `Your refund of ${formatPaise(cancellationQuote.quote.refundPaise)} will be processed manually within 5–7 working days.`
            : "The shop/admin will process any refund manually.",
          undefined,
          "info",
        );
      }
    } catch (error) {
      setCancelDialogVisible(false);
      showAppAlert("Could not cancel", getCustomerBookingErrorMessage(error));
    } finally {
      setCancelling(false);
    }
  };

  const payOnline = async () => {
    if (!booking || paying) return;
    setPaying(true);
    let checkoutCompleted = false;
    try {
      const order = await createAppointmentPaymentOrder(booking.id);
      const result = await openAppointmentCheckout(order);
      checkoutCompleted = true;
      setConfirmationNeededId(booking.id);
      const verified = await verifyAppointmentPayment(booking.id, result);
      setConfirmationNeededId(null);
      setBooking((current) =>
        current ? { ...current, paymentStatus: verified.paymentStatus, paymentAwaitingCapture: false } : current,
      );
      showAppAlert(
        "Payment successful",
        "Your payment was received and your booking is confirmed.",
        undefined,
        "success",
      );
    } catch (error) {
      if (checkoutCompleted) {
        showAppAlert(
          "Payment confirmation pending",
          "Your payment could not yet be confirmed. Please do not pay again; check this booking or contact support.",
          undefined,
          "info",
        );
        return;
      }
      const detail =
        typeof error === "object" &&
        error !== null &&
        "description" in error &&
        typeof error.description === "string"
          ? error.description
          : isAxiosError(error)
            ? getCustomerBookingErrorMessage(error)
            : "Payment was not completed. You can try again.";
      showAppAlert("Payment not completed", detail);
    } finally {
      setPaying(false);
    }
  };

  const openCancelDialog = async () => {
    if (!booking || cancelling) return;
    setCancelling(true);
    try {
      setCancellationQuote(await fetchCancellationQuote(booking.id));
      setCancelDialogVisible(true);
    } catch (error) {
      showAppAlert("Could not load cancellation policy", getCustomerBookingErrorMessage(error));
    } finally {
      setCancelling(false);
    }
  };

  const hasSuggestion =
    (booking?.status === "PENDING" || booking?.status === "CONFIRMED") &&
    Boolean(booking?.proposedStartTime && booking?.proposedEndTime);

  const answerSuggestion = async (accept: boolean) => {
    if (!booking || responding) return;
    setResponding(true);
    try {
      const updated = await respondToSlotSuggestion(booking.id, accept);
      setBooking(updated);
      showAppAlert(
        accept ? "Time accepted" : "Time declined",
        accept
          ? "Your booking is confirmed for the new time."
          : updated.status === "CANCELLED"
            ? "The booking was cancelled."
            : "Your original booking time is unchanged.",
        undefined,
        accept ? "success" : "info",
      );
    } catch (error) {
      showAppAlert("Could not respond", getCustomerBookingErrorMessage(error));
    } finally {
      setResponding(false);
    }
  };

  const meta = booking
    ? statusMeta(booking.status, colors.textSecondary)
    : null;
  const canCancel =
    booking?.status === "PENDING" || booking?.status === "CONFIRMED";

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        style={styles.scroll}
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
              onPress={() => router.replace("/history")}
              accessibilityRole="button"
              accessibilityLabel="Back to history"
            >
              <Ionicons name="arrow-back" size={20} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.heading}>
              {booking?.status === "CONFIRMED"
                ? "Booking Confirmation"
                : booking?.status === "REJECTED"
                  ? "Advance Payment"
                  : "Request details"}
            </Text>
            <View style={styles.headerSpacer} />
          </View>

          {isLoading ? (
            <ActivityIndicator color="#F97316" style={styles.loader} />
          ) : errorMessage || !booking || !meta ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>
                {errorMessage || "Request not found."}
              </Text>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => {
                  void loadBooking();
                }}
              >
                <Text style={styles.retryButtonText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              {pollError ? (
                <Text style={styles.errorText} accessibilityLiveRegion="polite">
                  {pollError}
                </Text>
              ) : null}
              {paymentRefreshError ? (
                <Text style={styles.errorText} accessibilityLiveRegion="polite">
                  {paymentRefreshError}
                </Text>
              ) : null}
              {booking.status === "CONFIRMED" ? (
                <BookingConfirmedCard
                  booking={booking}
                  paymentSettings={paymentSettings}
                  canPayOnline={needsOnlinePayment}
                  paymentBreakdown={needsOnlinePayment ? paymentBreakdown : null}
                  paymentPending={paymentPending}
                  onViewHistory={() => router.replace("/history")}
                  onPrimaryAction={() => {
                    if (verification?.arrivedAt) {
                      router.push(`/service-start-qr?id=${booking.id}`);
                      return;
                    }
                    router.push("/scan-shop-qr");
                  }}
                  primaryLabel={
                    verification?.arrivedAt
                      ? "Show service QR"
                      : "Scan shop QR"
                  }
                />
              ) : booking.status === "REJECTED" ? (
                <BookingRejectedCard
                  booking={booking}
                  paymentSettings={paymentSettings}
                  onViewOtherBarbers={() =>
                    router.push(`/shop/${booking.shopId}`)
                  }
                  onViewOtherSlots={() =>
                    router.push(`/shop/${booking.shopId}`)
                  }
                />
              ) : (
                <View
                  style={[
                    styles.statusBanner,
                    booking.status === "PENDING"
                      ? styles.statusBannerPending
                      : null,
                  ]}
                >
                  <View style={styles.statusBannerTop}>
                    <View
                      style={[styles.statusDot, { backgroundColor: meta.color }]}
                    />
                    <Text style={[styles.statusLabel, { color: meta.color }]}>
                      {meta.label}
                    </Text>
                  </View>
                  <Text style={styles.bannerTitle}>{meta.bannerTitle}</Text>
                  {booking.status === "PENDING" && approvalDeadline !== null ? (
                    <Text style={styles.bannerBody}>
                      {approvalSecondsRemaining(approvalDeadline, approvalNow) > 0
                        ? `${approvalSecondsRemaining(approvalDeadline, approvalNow)} seconds remaining for barber approval`
                        : "Checking request status..."}
                    </Text>
                  ) : null}
                  {meta.bannerBody ? (
                    <Text style={styles.bannerBody}>{meta.bannerBody}</Text>
                  ) : null}
                  {booking.status === "CANCELLED" && booking.cancelReason ? (
                    <Text style={styles.bannerBody}>
                      Reason: {booking.cancelReason}
                    </Text>
                  ) : null}
                </View>
              )}

              {hasSuggestion && booking ? (
                <View style={styles.suggestBox}>
                  <Text style={styles.suggestTitle}>New time suggested</Text>
                  <Text style={styles.suggestBody}>
                    {booking.shopName} suggested{" "}
                    {formatBookingDate(booking.proposedDate ?? booking.date)},{" "}
                    {formatTime12h(booking.proposedStartTime ?? "")} –{" "}
                    {formatTime12h(booking.proposedEndTime ?? "")}.
                  </Text>
                  <View style={styles.suggestActions}>
                    <TouchableOpacity
                      style={[
                        styles.suggestDecline,
                        responding ? styles.buttonDisabled : null,
                      ]}
                      disabled={responding}
                      onPress={() => void answerSuggestion(false)}
                      accessibilityRole="button"
                      accessibilityLabel="Decline suggested time"
                    >
                      <Text style={styles.cancelButtonText}>Decline</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.suggestAccept,
                        responding ? styles.buttonDisabled : null,
                      ]}
                      disabled={responding}
                      onPress={() => void answerSuggestion(true)}
                      accessibilityRole="button"
                      accessibilityLabel="Accept suggested time"
                    >
                      {responding ? (
                        <ActivityIndicator color="#fff" />
                      ) : (
                        <Text style={styles.verifyButtonText}>Accept</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              <Text style={styles.sectionTitle}>Booking summary</Text>

              <DetailRow
                icon="storefront-outline"
                label="Shop"
                value={booking.shopName}
                styles={styles}
                accentColor={colors.accent}
              />
              <DetailRow
                icon="cut-outline"
                label="Barber"
                value={booking.staffName ?? "Any available"}
                styles={styles}
                accentColor={colors.accent}
              />
              <DetailRow
                icon="list-outline"
                label="Services"
                value={booking.serviceName}
                styles={styles}
                accentColor={colors.accent}
              />
              <DetailRow
                icon="calendar-outline"
                label="Booking date"
                value={formatBookingDate(booking.date)}
                styles={styles}
                accentColor={colors.accent}
              />
              <DetailRow
                icon="time-outline"
                label="Booking time"
                value={`${formatTime12h(booking.startTime)} – ${formatTime12h(booking.endTime)}`}
                styles={styles}
                accentColor={colors.accent}
              />
              <DetailRow
                icon="cash-outline"
                label="Service amount"
                value={formatInr(booking.priceInr)}
                styles={styles}
                accentColor={colors.accent}
              />
              <DetailRow
                icon="wallet-outline"
                label="Payment"
                value={booking.paymentStatus === "PAID"
                  ? "Payment successful"
                  : paymentPending
                    ? "Payment confirmation pending — do not pay again"
                    : formatPaymentLabel(paymentSettings, booking.priceInr)}
                styles={styles}
                accentColor={colors.accent}
              />

              {booking.status === "CONFIRMED" ||
              booking.status === "IN_PROGRESS" ||
              booking.status === "COMPLETED" ? (
                <View style={styles.verifyBox}>
                  <Text style={styles.sectionTitle}>Check-in & service</Text>
                  <Text style={styles.verifyHint}>
                    {verification?.arrivedAt
                      ? `Checked in · ${new Date(verification.arrivedAt).toLocaleTimeString()}`
                      : "At the shop, scan the shop QR to check in."}
                  </Text>
                  {!verification?.arrivedAt &&
                  booking.status === "CONFIRMED" ? (
                    <TouchableOpacity
                      style={styles.verifyButton}
                      onPress={() => router.push("/scan-shop-qr")}
                    >
                      <Text style={styles.verifyButtonText}>
                        Scan shop QR
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  {verification?.arrivedAt && !verification.actualStartAt ? (
                    <>
                      <TouchableOpacity
                        style={styles.verifyButton}
                        disabled={serviceQrLoading}
                        onPress={() => {
                          void (async () => {
                            setServiceQrLoading(true);
                            try {
                              const qr = await issueServiceStartQr(booking.id);
                              setServiceQr(qr);
                            } catch (error) {
                              showAppAlert(
                                "Could not create QR",
                                getVerificationErrorMessage(error),
                              );
                            } finally {
                              setServiceQrLoading(false);
                            }
                          })();
                        }}
                      >
                        {serviceQrLoading ? (
                          <ActivityIndicator color="#fff" />
                        ) : (
                          <Text style={styles.verifyButtonText}>
                            {serviceQr
                              ? "Refresh service QR"
                              : "Show service QR"}
                          </Text>
                        )}
                      </TouchableOpacity>
                      {serviceQr ? (
                        <View style={styles.qrWrap}>
                          <QRCode
                            value={serviceQr.qrPayload}
                            size={180}
                            backgroundColor="#fff"
                          />
                          <Text style={styles.verifyHint}>
                            Show this to your barber · expires{" "}
                            {new Date(serviceQr.expiresAt).toLocaleTimeString()}
                          </Text>
                        </View>
                      ) : null}
                    </>
                  ) : null}
                  {verification?.actualStartAt ? (
                    <Text style={styles.verifyHint}>
                      Service started ·{" "}
                      {new Date(verification.actualStartAt).toLocaleTimeString()}
                    </Text>
                  ) : null}
                  {verification?.bookingScore != null ? (
                    <Text style={styles.scoreText}>
                      Score: {verification.bookingScore}/
                      {verification.maxBookingScore ?? 10} (
                      {verification.basePoints} base +{" "}
                      {verification.punctualityPoints} punctuality)
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {canCancel ? (
                <TouchableOpacity
                  style={[
                    styles.cancelButton,
                    cancelling ? styles.buttonDisabled : null,
                  ]}
                  disabled={cancelling}
                  onPress={() => void openCancelDialog()}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel booking"
                >
                  {cancelling ? (
                    <ActivityIndicator color="#F87171" />
                  ) : (
                    <Text style={styles.cancelButtonText}>Cancel request</Text>
                  )}
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity
                style={styles.homeButton}
                onPress={() => router.replace("/(tabs)")}
                accessibilityRole="button"
                accessibilityLabel="Back to home"
              >
                <Text style={styles.homeButtonText}>Back to home</Text>
              </TouchableOpacity>
            </>
          )}
        </LinearGradient>
      </ScrollView>

      {!isLoading && !errorMessage && needsOnlinePayment ? (
        <View style={styles.paymentDock}>
          <TouchableOpacity
            style={[styles.paymentDockButton, paying ? styles.buttonDisabled : null]}
            onPress={() => void payOnline()}
            disabled={paying}
            accessibilityRole="button"
            accessibilityLabel="Pay booking advance with Razorpay"
            accessibilityState={{ disabled: paying, busy: paying }}
          >
            <Text style={styles.paymentDockButtonText}>
              {paying
                ? "Opening payment options..."
                : paymentBreakdown
                  ? `Pay ${formatPaise(paymentBreakdown.payablePaise)} now`
                  : "Pay advance now"}
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <CancelBookingDialog
        visible={cancelDialogVisible}
        shopName={booking?.shopName}
        cancellation={cancellationQuote}
        busy={cancelling}
        onKeep={() => {
          if (!cancelling) setCancelDialogVisible(false);
        }}
        onConfirmCancel={() => {
          void runCancel();
        }}
      />
    </SafeAreaView>
  );
}

function createStyles(colors: AppColors) {
  return StyleSheet.create({
  suggestBox: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#F97316",
    padding: 16,
    marginBottom: 16,
    gap: 8,
  },
  suggestTitle: {
    color: "#F97316",
    fontSize: 16,
    fontWeight: "700",
  },
  suggestBody: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  suggestActions: {
    flexDirection: "row",
    gap: 12,
    marginTop: 4,
  },
  suggestDecline: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#F87171",
    paddingVertical: 12,
  },
  suggestAccept: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    backgroundColor: "#F97316",
    paddingVertical: 12,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },

  scroll: {
    flex: 1,
  },

  paymentDock: {
    backgroundColor: colors.backgroundCard,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },

  paymentDockButton: {
    backgroundColor: "#BFDBFE",
    borderRadius: 999,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: "center",
  },

  paymentDockButtonText: {
    color: "#0F172A",
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 0.3,
    textTransform: "uppercase",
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

  loader: {
    marginTop: 32,
    marginBottom: 16,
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

  statusBanner: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundMuted,
    padding: 16,
    marginBottom: 20,
  },

  statusBannerPending: {
    borderColor: "rgba(251,191,36,0.45)",
    backgroundColor: "rgba(251,191,36,0.08)",
  },

  statusBannerTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },

  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  statusLabel: {
    fontSize: 13,
    fontWeight: "700",
  },

  bannerTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: "800",
  },

  bannerBody: {
    marginTop: 6,
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },

  sectionTitle: {
    color: colors.textSecondary,
    fontSize: 13,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginBottom: 8,
  },

  detailRow: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },

  detailIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(249,115,22,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },

  detailCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },

  detailLabel: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: "600",
  },

  detailValue: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "700",
  },

  verifyBox: {
    marginTop: 20,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },

  verifyHint: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
  },

  verifyButton: {
    borderRadius: 14,
    backgroundColor: colors.accent,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },

  verifyButtonText: {
    color: colors.accentText,
    fontWeight: "800",
    fontSize: 15,
  },

  qrWrap: {
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 16,
    marginBottom: 8,
  },

  scoreText: {
    color: colors.text,
    fontWeight: "700",
    fontSize: 14,
    marginTop: 4,
  },

  cancelButton: {
    marginTop: 20,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "rgba(248,113,113,0.45)",
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  cancelButtonText: {
    color: "#F87171",
    fontWeight: "700",
    fontSize: 15,
  },

  homeButton: {
    marginTop: 12,
    borderRadius: 14,
    backgroundColor: colors.accent,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  homeButtonText: {
    color: colors.accentText,
    fontWeight: "800",
    fontSize: 15,
  },

  buttonDisabled: {
    opacity: 0.7,
  },
});
}
