import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  fetchMyPayoutMethod,
  getPayoutMethodError,
  submitPayoutMethod,
  type PayoutMethod,
} from "@/services/payout-methods-api";

const labels = {
  NOT_SUBMITTED: "Not submitted",
  IN_REVIEW: "In review",
  APPROVED: "Approved",
  REJECTED: "Rejected",
} as const;

export default function BarberPaymentMethodScreen() {
  const router = useRouter();
  const [method, setMethod] = useState<PayoutMethod | null>(null);
  const [name, setName] = useState("");
  const [upi, setUpi] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setMessage("");
    void fetchMyPayoutMethod().then((data) => {
      if (!active) return;
      setMethod(data);
      setName(data.accountName ?? "");
      setUpi(data.upiId ?? "");
    }).catch((error: unknown) => {
      if (active) setMessage(getPayoutMethodError(error));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []));

  const save = async () => {
    if (name.trim().length < 2 || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-zA-Z][a-zA-Z0-9.-]+$/.test(upi.trim())) {
      setMessage("Enter your account holder name and a valid UPI ID.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const saved = await submitPayoutMethod(name.trim(), upi.trim());
      setMethod(saved);
      setMessage("Submitted for admin review.");
    } catch (error) {
      setMessage(getPayoutMethodError(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Go back" style={styles.back}>
            <Ionicons name="arrow-back" size={22} color="#0F172A" />
          </TouchableOpacity>
          <Text style={styles.title}>Payment method</Text>
          <Text style={styles.help}>Add the UPI ID belonging to the shop owner. Changing details requires a new review.</Text>
          {loading ? <ActivityIndicator color="#0B5A47" /> : method ? (
            <>
              <Text style={styles.status}>Status: {labels[method.status]}</Text>
              {method.rejectionReason ? <Text style={styles.error}>Reason: {method.rejectionReason}</Text> : null}
              <Text style={styles.label}>Account holder name</Text>
              <TextInput style={styles.input} value={name} onChangeText={setName} maxLength={120} placeholder="Name on UPI account" />
              <Text style={styles.label}>UPI ID</Text>
              <TextInput style={styles.input} value={upi} onChangeText={setUpi} maxLength={120} autoCapitalize="none" autoCorrect={false} placeholder="name@upi" />
              <Text style={styles.help}>Approval is an admin review only. It does not activate Razorpay or automatic payouts.</Text>
              <TouchableOpacity style={styles.button} disabled={saving} onPress={() => void save()}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Submit for review</Text>}
              </TouchableOpacity>
            </>
          ) : null}
          {message ? <Text style={styles.message} accessibilityRole="alert">{message}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F5F8F6" },
  content: { padding: 20, gap: 12 },
  back: { alignSelf: "flex-start", padding: 8 },
  title: { fontSize: 24, fontWeight: "800", color: "#0F172A" },
  help: { color: "#52645C", lineHeight: 20 },
  status: { fontWeight: "700", color: "#0B5A47", marginVertical: 8 },
  label: { fontWeight: "700", color: "#334155" },
  input: { backgroundColor: "#fff", borderColor: "#CBD5E1", borderWidth: 1, borderRadius: 10, padding: 12, color: "#0F172A" },
  button: { backgroundColor: "#0B5A47", borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "700" },
  error: { color: "#B91C1C" },
  message: { color: "#334155", lineHeight: 20 },
});
