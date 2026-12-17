import { Ionicons } from "@expo/vector-icons";
import React from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppAlertHost } from "@/components/app-alert-host";
import { CANCELLATION_POLICY_TEXT } from "@/constants/cancellation-policy";
import type { CancellationQuote } from "@/services/customer-bookings-api";
import { formatPaise } from "@/services/payment-breakdown";

type CancelBookingDialogProps = {
  visible: boolean;
  shopName?: string;
  cancellation: CancellationQuote | null;
  busy?: boolean;
  onKeep: () => void;
  onConfirmCancel: () => void;
};

export function CancelBookingDialog({
  visible,
  shopName,
  cancellation,
  busy = false,
  onKeep,
  onConfirmCancel,
}: CancelBookingDialogProps) {
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={busy ? undefined : onKeep}
    >
      <Pressable
        style={styles.backdrop}
        onPress={busy ? undefined : onKeep}
      >
        <Pressable
          style={[styles.card, { marginBottom: Math.max(insets.bottom, 16) }]}
          onPress={(event) => event.stopPropagation()}
        >
          <ScrollView contentContainerStyle={styles.dialogContent}>
          <View style={styles.iconWrap}>
            <Ionicons name="close-circle" size={48} color="#0B5A47" />
          </View>

          <Text style={styles.title}>Cancel this request?</Text>
          <Text style={styles.message}>
            {shopName
              ? `Your booking request at ${shopName} will be cancelled.`
              : "Your booking request will be cancelled."}{" "}
            You can book again later if you change your mind.
          </Text>

          <Text style={styles.policyTitle}>Cancellation policy</Text>
          <Text style={styles.policy}>
            {CANCELLATION_POLICY_TEXT}
          </Text>
          {cancellation && !cancellation.policyVersion ? (
            <Text style={styles.policy}>This new policy does not apply to this earlier booking. Contact support about any paid advance.</Text>
          ) : null}
          {cancellation?.quote ? (
            <Text style={styles.policy}>
              {`Paid advance: ${formatPaise(cancellation.quote.advancePaise)}\nNon-refundable fees: ${formatPaise(cancellation.quote.feesPaise)}\nPenalty: ${cancellation.quote.penaltyPercent}% (${formatPaise(cancellation.quote.advancePaise - cancellation.quote.refundPaise)})\nRefund: ${formatPaise(cancellation.quote.refundPaise)}\nShop share: ${formatPaise(cancellation.quote.barberPaise)}`}
            </Text>
          ) : cancellation && !cancellation.paid ? (
            <Text style={styles.policy}>No payment is recorded, so no penalty is due. If a pending payment is captured later, contact support for a manual refund.</Text>
          ) : null}

          <TouchableOpacity
            style={[styles.primaryButton, busy ? styles.buttonDisabled : null]}
            onPress={onConfirmCancel}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Confirm cancel request"
            accessibilityState={{ disabled: busy, busy }}
          >
            {busy ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.primaryButtonText}>Yes, cancel request</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.secondaryButton, busy ? styles.buttonDisabled : null]}
            onPress={onKeep}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Keep request"
          >
            <Text style={styles.secondaryButtonText}>Keep request</Text>
          </TouchableOpacity>
          </ScrollView>
        </Pressable>
      </Pressable>
      {visible ? <AppAlertHost priority={1} /> : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    justifyContent: "center",
    paddingHorizontal: 24,
  },

  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    paddingHorizontal: 22,
    paddingTop: 28,
    paddingBottom: 18,
    maxHeight: "90%",
    borderWidth: 1,
    borderColor: "#D1FAE5",
  },
  dialogContent: { alignItems: "center" },
  policyTitle: { fontWeight: "800", color: "#0F172A", alignSelf: "flex-start", marginBottom: 6 },
  policy: { color: "#334155", fontSize: 13, lineHeight: 19, marginBottom: 12, alignSelf: "stretch" },

  iconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#ECFDF5",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },

  title: {
    fontSize: 22,
    fontWeight: "800",
    color: "#0F172A",
    textAlign: "center",
  },

  message: {
    marginTop: 10,
    marginBottom: 20,
    fontSize: 14,
    lineHeight: 21,
    color: "#475569",
    textAlign: "center",
  },

  primaryButton: {
    width: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#0B5A47",
    borderRadius: 12,
    paddingVertical: 14,
    minHeight: 50,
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

  buttonDisabled: {
    opacity: 0.7,
  },
});
