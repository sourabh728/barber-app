import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { showAppAlert } from "@/utils/app-alert";
import {
  fetchPayoutReviews,
  getPayoutMethodError,
  reviewPayoutMethod,
  type PayoutReview,
} from "@/services/payout-methods-api";

export default function AdminPaymentMethodsScreen() {
  const router = useRouter();
  const [rows, setRows] = useState<PayoutReview[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRows(await fetchPayoutReviews());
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

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
      >
        <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Go back" style={styles.back}>
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.title}>Payment method reviews</Text>
        <Text style={styles.help}>Manually check the UPI account holder before approval. Approval does not link Razorpay or enable payouts.</Text>
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        {loading && rows.length === 0 ? <ActivityIndicator color="#0B5A47" /> : null}
        {!loading && rows.length === 0 ? <Text style={styles.help}>No payment methods submitted yet.</Text> : null}
        {rows.map((item) => (
          <View key={item.id} style={styles.card}>
            <Text style={styles.name}>{item.owner.name}</Text>
            <Text style={styles.help}>{item.owner.email} · {item.owner.shops.map((shop) => shop.name).join(", ") || "No shop"}</Text>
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
      </ScrollView>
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
