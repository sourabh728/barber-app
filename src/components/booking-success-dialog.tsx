import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import {
    Modal,
    Pressable,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useBookingStatusPolling } from "@/hooks/use-booking-status-polling";
import {
    getCustomerBookingErrorMessage,
    type CustomerBooking,
} from "@/services/customer-bookings-api";
import { approvalSecondsRemaining } from "@/utils/approval-countdown";

type BookingSuccessDialogProps = {
  visible: boolean;
  shopName?: string;
  bookingId: string | null;
  approvalRemainingMs: number | null;
  resendBusy: boolean;
  onViewRequest: () => void;
  onResendRequest: () => void;
  onBackHome: () => void;
};

export function BookingSuccessDialog({
  visible,
  shopName,
  bookingId,
  approvalRemainingMs,
  resendBusy,
  onViewRequest,
  onResendRequest,
  onBackHome,
}: BookingSuccessDialogProps) {
  const insets = useSafeAreaInsets();
  const [timedOut, setTimedOut] = useState(false);
  const [pollError, setPollError] = useState("");
  const [deadline, setDeadline] = useState<number | null>(() =>
    approvalRemainingMs === null ? null : Date.now() + approvalRemainingMs,
  );
  const [now, setNow] = useState(Date.now);

  const onUpdate = useCallback(
    (booking: CustomerBooking) => {
      setPollError("");
      if (booking.status === "CANCELLED" &&
          booking.cancelReason === "Barber did not respond within 60 seconds") {
        setTimedOut(true);
        return;
      }
      if (booking.status !== "PENDING" || booking.proposedStartTime) {
        onViewRequest();
        return;
      }
      if (typeof booking.approvalRemainingMs === "number") {
        setDeadline(Date.now() + booking.approvalRemainingMs);
      }
    },
    [onViewRequest],
  );

  const onError = useCallback((error: unknown) => {
    setPollError(
      `Could not refresh booking status: ${getCustomerBookingErrorMessage(error)} Retrying automatically.`,
    );
  }, []);

  useBookingStatusPolling(bookingId, visible, onUpdate, onError);

  useEffect(() => {
    if (!visible || timedOut) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [visible, timedOut]);

  const seconds = deadline === null ? null : approvalSecondsRemaining(deadline, now);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => { if (!resendBusy) onViewRequest(); }}
    >
      <Pressable style={styles.backdrop} onPress={resendBusy ? undefined : onViewRequest}>
        <Pressable
          style={[
            timedOut ? styles.timeoutCard : styles.card,
            { marginBottom: Math.max(insets.bottom, 16) },
          ]}
          onPress={(event) => event.stopPropagation()}
        >
          {timedOut ? (
            <>
              <View style={styles.timeoutBadgeWrap}>
                <Ionicons name="time-outline" size={18} color="#F8FAFC" />
              </View>

              <Text style={styles.timeoutTitle}>
                Apologies, Barber is currently unavailable.
              </Text>

              <Text style={styles.timeoutBody}>
                The barber did not respond within 60 seconds. This request was
                cancelled. You can try the same booking again or go home.
              </Text>

              <View style={styles.timeoutPill}>
                <Ionicons name="warning-outline" size={14} color="#F8FAFC" />
                <Text style={styles.timeoutPillText}>NO BARBER RESPONSE</Text>
              </View>

              <TouchableOpacity
                style={styles.timeoutPrimaryButton}
                onPress={onResendRequest}
                disabled={resendBusy}
                accessibilityRole="button"
                accessibilityLabel="Re-send request to this barber"
              >
                <Text style={styles.timeoutPrimaryText}>
                  {resendBusy ? "SENDING..." : "RE-SEND THE SAME REQUEST"}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.timeoutHomeButton}
                onPress={onBackHome}
                disabled={resendBusy}
                accessibilityRole="button"
                accessibilityLabel="Back to home"
              >
                <Text style={styles.timeoutHomeText}>BACK TO HOME</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.iconWrap}>
                <Ionicons name="checkmark-circle" size={48} color="#16A34A" />
              </View>

              <Text style={styles.title}>Request sent</Text>
              <Text style={styles.message}>
                {shopName
                  ? `Your booking request was sent to ${shopName}.`
                  : "Your booking request was sent to the shop."}{" "}
                Please wait for the barber to accept or decline — don’t book
                elsewhere until you see the result.
              </Text>

              <View style={styles.statusPill}>
                <View style={styles.statusDot} />
                <Text style={styles.statusText}>Pending approval</Text>
              </View>
              <Text style={styles.countdown} accessibilityLiveRegion="polite">
                {seconds === null
                  ? "Checking approval deadline..."
                  : seconds > 0
                    ? `${seconds} seconds remaining`
                    : "Checking request status..."}
              </Text>

              {pollError ? (
                <Text style={styles.errorText} accessibilityLiveRegion="polite">
                  {pollError}
                </Text>
              ) : null}

              <TouchableOpacity
                style={styles.primaryButton}
                onPress={onViewRequest}
                accessibilityRole="button"
                accessibilityLabel="View request status"
              >
                <Ionicons name="time-outline" size={18} color="#FFFFFF" />
                <Text style={styles.primaryButtonText}>View request status</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryButton}
                onPress={onViewRequest}
                accessibilityRole="button"
                accessibilityLabel="OK"
              >
                <Text style={styles.secondaryButtonText}>OK</Text>
              </TouchableOpacity>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.5)",
    justifyContent: "center",
    paddingHorizontal: 24,
  },

  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    paddingHorizontal: 22,
    paddingTop: 28,
    paddingBottom: 18,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#DCFCE7",
  },

  timeoutCard: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#1F2937",
    borderRadius: 18,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 18,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "rgba(148, 163, 184, 0.45)",
  },

  timeoutBadgeWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "rgba(148, 163, 184, 0.18)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },

  timeoutTitle: {
    fontSize: 30,
    fontWeight: "800",
    color: "#F8FAFC",
    textAlign: "center",
    lineHeight: 36,
    marginBottom: 14,
  },

  timeoutBody: {
    color: "#E2E8F0",
    fontSize: 15,
    lineHeight: 23,
    textAlign: "center",
    marginBottom: 14,
  },

  timeoutPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 18,
    alignSelf: "stretch",
    justifyContent: "center",
  },

  timeoutPillText: {
    color: "#F8FAFC",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 0.5,
  },

  timeoutPrimaryButton: {
    width: "100%",
    backgroundColor: "rgba(255,255,255,0.08)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    paddingVertical: 14,
    alignItems: "center",
    marginBottom: 10,
  },

  timeoutPrimaryText: {
    color: "#F8FAFC",
    fontWeight: "800",
    fontSize: 14,
    letterSpacing: 0.5,
    textAlign: "center",
  },

  timeoutSecondaryButton: {
    width: "100%",
    backgroundColor: "rgba(255,255,255,0.04)",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    paddingVertical: 14,
    alignItems: "center",
    marginBottom: 10,
  },

  timeoutSecondaryText: {
    color: "#F8FAFC",
    fontWeight: "800",
    fontSize: 14,
    letterSpacing: 0.5,
    textAlign: "center",
  },

  timeoutHomeButton: {
    width: "100%",
    backgroundColor: "#16A34A",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(34,197,94,0.45)",
    paddingVertical: 15,
    alignItems: "center",
  },

  timeoutHomeText: {
    color: "#F8FAFC",
    fontWeight: "800",
    fontSize: 14,
    letterSpacing: 0.5,
    textAlign: "center",
  },

  iconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#F0FDF4",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },

  title: {
    fontSize: 22,
    fontWeight: "800",
    color: "#14532D",
    textAlign: "center",
  },

  message: {
    marginTop: 10,
    fontSize: 14,
    lineHeight: 21,
    color: "#475569",
    textAlign: "center",
  },

  statusPill: {
    marginTop: 14,
    marginBottom: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FEF3C7",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },

  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#D97706",
  },

  statusText: {
    color: "#92400E",
    fontWeight: "700",
    fontSize: 12,
  },
  countdown: {
    color: "#92400E",
    fontSize: 16,
    fontWeight: "800",
    marginBottom: 14,
    textAlign: "center",
  },
  errorText: {
    color: "#B91C1C",
    marginBottom: 12,
    textAlign: "center",
  },

  primaryButton: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#0B5A47",
    borderRadius: 12,
    paddingVertical: 14,
  },

  primaryButtonText: {
    color: "#FFFFFF",
    fontWeight: "800",
    fontSize: 15,
  },

  secondaryButton: {
    width: "100%",
    marginTop: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E2E8F0",
    backgroundColor: "#F8FAFC",
    paddingVertical: 13,
    alignItems: "center",
  },

  secondaryButtonText: {
    color: "#334155",
    fontWeight: "700",
    fontSize: 15,
  },
});
