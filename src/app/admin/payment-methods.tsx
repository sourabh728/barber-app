import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { showAppAlert } from "@/utils/app-alert";
import {
  fetchPayoutReviews,
  getPayoutMethodError,
  reviewPayoutMethod,
  type PayoutReview,
} from "@/services/payout-methods-api";
import {
  fetchRouteAccounts,
  routeAccountAction,
  type RouteAccount,
} from "@/services/route-accounts-api";

export default function AdminPaymentMethodsScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<PayoutReview[]>([]);
  const [routeRows, setRouteRows] = useState<RouteAccount[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [reviews, routeReviews] = await Promise.all([fetchPayoutReviews(), fetchRouteAccounts()]);
      setRows(reviews);
      setRouteRows(routeReviews);
    } catch (err) {
      setError(getPayoutMethodError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const review = async (item: PayoutReview, decision: "APPROVED" | "REJECTED") => {
    const reason = reasons[item.id]?.trim();
    if (decision === "REJECTED" && (!reason || reason.length < 3)) {
      setError("Enter a reason of at least 3 characters before rejecting.");
      return;
    }
    setBusy(item.id);
    setError("");
    try {
      await reviewPayoutMethod(item.id, item.revision, decision, reason);
      setReasons((current) => ({ ...current, [item.id]: "" }));
      await load();
    } catch (err) {
      setError(getPayoutMethodError(err));
    } finally {
      setBusy(null);
    }
  };

  const confirmApproval = (item: PayoutReview) => {
    showAppAlert(
      "Approve payment method?",
      "Confirm that you have manually checked the account holder and UPI details. This does not create a Razorpay account or enable payouts.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Approve", onPress: () => void review(item, "APPROVED") },
      ],
    );
  };

  const routeAction = async (item: RouteAccount, action: "create" | "confirm-name" | "reject" | "refresh") => {
    const reason = reasons[item.id]?.trim();
    if (action === "reject" && (!reason || reason.length < 3)) {
      setError("Enter a reason of at least 3 characters before rejecting.");
      return;
    }
    setBusy(item.id);
    setError("");
    try {
      await routeAccountAction(item, action, reason);
      await load();
    } catch (err) {
      setError(getPayoutMethodError(err));
    } finally {
      setBusy(null);
    }
  };

  const confirmRouteAction = (item: RouteAccount, action: "create" | "confirm-name") => {
    showAppAlert(
      action === "create" ? "Create linked account?" : "Confirm holder name?",
      action === "create"
        ? "Create this linked account with Razorpay using the submitted details?"
        : "Confirm that you checked the bank-returned VPA holder name in Razorpay and documented that it matches the beneficiary.",
      [{ text: "Cancel", style: "cancel" }, { text: "Confirm", onPress: () => void routeAction(item, action) }],
    );
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAwareScrollView
        bottomOffset={24}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
      >
        <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Go back" style={styles.back}>
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.title}>Payment method reviews</Text>
        <Text style={styles.help}>Review manual payment methods or existing linked accounts. Approval does not enable automatic payouts.</Text>
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        <Text style={styles.name}>Razorpay linked accounts</Text>
        {!loading && routeRows.length === 0 ? <Text style={styles.help}>No linked account submissions yet.</Text> : null}
        {routeRows.map((item) => (
          <View key={item.id} style={styles.card}>
            <Text style={styles.name}>{item.owner?.name}</Text>
            <Text style={styles.detail}>Legal name: {item.details.legalBusinessName}</Text>
            <Text style={styles.detail}>Business type: {item.details.businessType}</Text>
            <Text style={styles.detail}>Email: {item.details.email} · Phone: {item.details.phone}</Text>
            <Text style={styles.detail}>UPI holder: {item.details.beneficiaryName} · {item.details.upiId}</Text>
            <Text style={styles.detail}>PAN: {item.details.pan || "Not supplied"} · GSTIN: {item.details.gst || "Not supplied"} · CIN: {item.details.cin || "Not supplied"}</Text>
            <Text style={styles.detail}>Status: {item.state.replaceAll("_", " ")} · Account: {item.razorpayAccountId || "Not created"}</Text>
            <Text style={styles.detail}>Activation: {item.activationStatus || "Unknown"} · Verification: {item.verificationStatus || "Unknown"}</Text>
            {item.rejectionReason ? <Text style={styles.error}>Reason: {item.rejectionReason}</Text> : null}
            {item.state === "IN_REVIEW" ? (
              <TextInput style={styles.input} value={reasons[item.id] ?? ""} onChangeText={(value) => setReasons((current) => ({ ...current, [item.id]: value }))} maxLength={300} placeholder="Reason if rejecting" />
            ) : null}
            <View style={styles.actions}>
              {["IN_REVIEW", "RETRY_CREATION", "CREATING"].includes(item.state) ? (
                <TouchableOpacity style={styles.approve} disabled={busy !== null} onPress={() => confirmRouteAction(item, "create")}><Text style={styles.approveText}>Create linked account</Text></TouchableOpacity>
              ) : null}
              {item.state === "NAME_MATCH_REQUIRED" ? (
                <>
                  <TouchableOpacity style={styles.approve} disabled={busy !== null} onPress={() => void routeAction(item, "refresh")}><Text style={styles.approveText}>Refresh status</Text></TouchableOpacity>
                  <TouchableOpacity style={styles.approve} disabled={busy !== null} onPress={() => confirmRouteAction(item, "confirm-name")}><Text style={styles.approveText}>Confirm name match</Text></TouchableOpacity>
                </>
              ) : null}
              {item.state === "IN_REVIEW" ? (
                <TouchableOpacity style={styles.reject} disabled={busy !== null} onPress={() => void routeAction(item, "reject")}><Text style={styles.rejectText}>Reject</Text></TouchableOpacity>
              ) : null}
            </View>
          </View>
        ))}
        <Text style={styles.name}>Manual payment method reviews</Text>
        {loading && rows.length === 0 ? <ActivityIndicator color="#0B5A47" /> : null}
        {!loading && rows.length === 0 ? <Text style={styles.help}>No payment methods submitted yet.</Text> : null}
        {rows.map((item) => (
          <View key={item.id} style={styles.card}>
            <Text style={styles.name}>{item.owner.name}</Text>
            <Text style={styles.help}>{item.owner.shops[0]?.name || "No shop"}</Text>
            <Text style={styles.detail}>Mobile: {item.owner.shops[0]?.phone?.trim() || item.owner.phone?.trim() || "Not provided"}</Text>
            <Text style={styles.detail}>Email: {item.owner.shops[0]?.email?.trim() || item.owner.email || "Not provided"}</Text>
            <Text style={styles.detail}>Account holder: {item.accountName}</Text>
            <Text style={styles.detail}>UPI ID: {item.upiId}</Text>
            <Text style={styles.detail}>Status: {item.status.replace("_", " ")}</Text>
            {item.rejectionReason ? <Text style={styles.error}>Reason: {item.rejectionReason}</Text> : null}
            {item.status === "IN_REVIEW" ? (
              <>
                <TextInput
                  style={styles.input}
                  value={reasons[item.id] ?? ""}
                  onChangeText={(value) => setReasons((current) => ({ ...current, [item.id]: value }))}
                  maxLength={300}
                  placeholder="Reason if rejecting"
                />
                <View style={styles.actions}>
                  <TouchableOpacity style={styles.approve} disabled={busy !== null} onPress={() => confirmApproval(item)}>
                    <Text style={styles.approveText}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.reject} disabled={busy !== null} onPress={() => void review(item, "REJECTED")}>
                    <Text style={styles.rejectText}>Reject</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : null}
          </View>
        ))}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F5F8F6" },
  content: { padding: 20, gap: 12 },
  back: { alignSelf: "flex-start", padding: 8 },
  title: { fontSize: 24, fontWeight: "800", color: "#0F172A" },
  help: { color: "#52645C", lineHeight: 20 },
  error: { color: "#B91C1C", lineHeight: 20 },
  card: { backgroundColor: "#fff", borderRadius: 12, padding: 16, gap: 8 },
  name: { fontWeight: "800", fontSize: 16, color: "#0F172A" },
  detail: { color: "#334155" },
  input: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 8, padding: 10, color: "#0F172A" },
  actions: { flexDirection: "row", gap: 10 },
  approve: { backgroundColor: "#0B5A47", borderRadius: 8, padding: 12 },
  approveText: { color: "#fff", fontWeight: "700" },
  reject: { backgroundColor: "#FEE2E2", borderRadius: 8, padding: 12 },
  rejectText: { color: "#B91C1C", fontWeight: "700" },
});
