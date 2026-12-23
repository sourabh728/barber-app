import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { fetchCurrentUser } from "@/services/auth-api";
import {
  fetchMyPayoutMethod,
  getPayoutMethodError,
  submitPayoutMethod,
  type PayoutMethod,
} from "@/services/payout-methods-api";
import { getPayoutProfile, validateManualPayout } from "@/utils/manual-payout-form";
import { showAppAlert } from "@/utils/app-alert";

export function ManualPayoutMethod() {
  const router = useRouter();
  const [profile, setProfile] = useState<ReturnType<typeof getPayoutProfile> | null>(null);
  const [method, setMethod] = useState<PayoutMethod | null>(null);
  const [upiId, setUpiId] = useState("");
  const [accountName, setAccountName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const loadId = useRef(0);
  const submitting = useRef(false);

  const load = useCallback(async () => {
    const id = ++loadId.current;
    setLoading(true);
    setMessage("");
    try {
      const [user, payout] = await Promise.all([fetchCurrentUser(), fetchMyPayoutMethod()]);
      if (id !== loadId.current) return;
      setProfile(getPayoutProfile(user));
      setMethod(payout);
      setUpiId(payout.upiId ?? "");
      setAccountName(payout.accountName ?? "");
    } catch (error) {
      if (id === loadId.current) {
        setProfile(null);
        setMessage(getPayoutMethodError(error));
      }
    } finally {
      if (id === loadId.current) setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void load();
    return () => { loadId.current += 1; };
  }, [load]));

  const save = async () => {
    if (!profile || submitting.current) return;
    const error = validateManualPayout(profile, upiId, accountName);
    if (error) {
      setMessage(error);
      return;
    }
    submitting.current = true;
    setSaving(true);
    setMessage("");
    try {
      const saved = await submitPayoutMethod(accountName.trim(), upiId.trim());
      setMethod(saved);
      showAppAlert(
        "Submitted for review",
        "Your payment details were submitted for admin review. Automatic payouts are not yet enabled.",
        [{ text: "OK", onPress: () => router.replace("/") }],
        "success",
      );
    } catch (error) {
      setMessage(getPayoutMethodError(error));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const profileField = (label: string, value: string) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value || "Not provided"}</Text>
    </View>
  );

  return (
    <SafeAreaView style={styles.screen}>
        <KeyboardAwareScrollView style={styles.screen} bottomOffset={24} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Go back" style={styles.back}>
            <Ionicons name="arrow-back" size={22} color="#0F172A" />
          </TouchableOpacity>
          <Text style={styles.title}>Payment method</Text>
          {loading ? <ActivityIndicator color="#0B5A47" /> : profile && method ? (
            <>
              <Text style={styles.status}>Status: {method.status.replaceAll("_", " ")}</Text>
              {method.rejectionReason ? <Text style={styles.error}>Reason: {method.rejectionReason}</Text> : null}
              {profileField("Shop name", profile.shopName)}
              {profileField("Owner name", profile.ownerName)}
              {profileField("Mobile number", profile.phone)}
              {profileField("Gmail ID (optional)", profile.email)}
              <View style={styles.field}>
                <Text style={styles.label}>UPI ID</Text>
                <TextInput style={styles.input} value={upiId} onChangeText={setUpiId} editable={!saving} accessibilityLabel="UPI ID" autoCapitalize="none" autoCorrect={false} maxLength={120} placeholder="name@upi" />
              </View>
              <View style={styles.field}>
                <Text style={styles.label}>UPI ID holder</Text>
                <TextInput style={styles.input} value={accountName} onChangeText={setAccountName} editable={!saving} accessibilityLabel="UPI ID holder" autoCapitalize="words" autoCorrect={false} maxLength={120} placeholder="Name registered with your UPI" />
              </View>
              <TouchableOpacity style={styles.button} disabled={saving} onPress={() => void save()}>
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Submit for review</Text>}
              </TouchableOpacity>
            </>
          ) : (
            <TouchableOpacity style={styles.button} onPress={() => void load()}>
              <Text style={styles.buttonText}>Try again</Text>
            </TouchableOpacity>
          )}
          {message ? <Text style={styles.message} accessibilityRole="alert">{message}</Text> : null}
        </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F5F8F6" },
  content: { padding: 20, gap: 12 },
  back: { alignSelf: "flex-start", padding: 8 },
  title: { fontSize: 24, fontWeight: "800", color: "#0F172A" },
  status: { fontWeight: "700", color: "#0B5A47", marginVertical: 8 },
  field: { gap: 6 },
  label: { fontWeight: "700", color: "#334155" },
  value: { backgroundColor: "#E8EFEB", borderRadius: 10, padding: 12, color: "#334155" },
  input: { backgroundColor: "#fff", borderColor: "#CBD5E1", borderWidth: 1, borderRadius: 10, padding: 12, color: "#0F172A" },
  button: { backgroundColor: "#0B5A47", borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "700" },
  error: { color: "#B91C1C" },
  message: { color: "#334155", lineHeight: 20 },
});
