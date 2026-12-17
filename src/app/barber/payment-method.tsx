import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ManualPayoutMethod } from "@/components/manual-payout-method";
import { getPayoutMethodError } from "@/services/payout-methods-api";
import {
  businessTypes,
  fetchMyRouteAccount,
  submitRouteAccount,
  type RouteAccount,
  type RouteAccountDetails,
} from "@/services/route-accounts-api";

const emptyDetails: RouteAccountDetails = {
  legalBusinessName: "",
  businessType: "individual",
  email: "",
  phone: "",
  beneficiaryName: "",
  upiId: "",
  pan: "",
  gst: "",
  cin: "",
  tncAccepted: false,
};

export default function BarberPaymentMethodScreen() {
  const router = useRouter();
  const [account, setAccount] = useState<RouteAccount | null>(null);
  const [details, setDetails] = useState<RouteAccountDetails>(emptyDetails);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setMessage("");
    setLoadFailed(false);
    void fetchMyRouteAccount().then((data) => {
      if (!active) return;
      setAccount(data);
      setDetails(data?.details ?? emptyDetails);
    }).catch((error: unknown) => {
      if (active) {
        setLoadFailed(true);
        setMessage(getPayoutMethodError(error));
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []));

  const update = (key: keyof RouteAccountDetails, value: string) => {
    setDetails((current) => ({ ...current, [key]: value }));
  };
  const locked = !!account && !["IN_REVIEW", "REJECTED"].includes(account.state);
  const save = async () => {
    if (!details.tncAccepted) {
      setMessage("Accept the Razorpay terms before submitting.");
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const saved = await submitRouteAccount({
        ...details,
        pan: details.pan?.trim() || undefined,
        gst: details.gst?.trim() || undefined,
        cin: details.cin?.trim() || undefined,
      });
      setAccount(saved);
      setMessage("Submitted for admin review. Payouts are not yet enabled.");
    } catch (error) {
      setMessage(getPayoutMethodError(error));
    } finally {
      setSaving(false);
    }
  };
  const field = (label: string, key: keyof RouteAccountDetails, placeholder: string, capital = false) => (
    <View key={key} style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={String(details[key] ?? "")}
        onChangeText={(value) => update(key, value)}
        editable={!locked}
        autoCapitalize={capital ? "characters" : "none"}
        autoCorrect={false}
        placeholder={placeholder}
      />
    </View>
  );

  if (!loading && !loadFailed && !account) {
    return <ManualPayoutMethod />;
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Go back" style={styles.back}>
            <Ionicons name="arrow-back" size={22} color="#0F172A" />
          </TouchableOpacity>
          <Text style={styles.title}>Payment method</Text>
          <Text style={styles.help}>Provide the shop owner&apos;s details for a Razorpay Route linked account. An admin must review and verify the UPI account holder.</Text>
          {loading ? <ActivityIndicator color="#0B5A47" /> : !loadFailed ? (
            <>
              <Text style={styles.status}>Status: {account ? account.state.replaceAll("_", " ") : "Not submitted"}</Text>
              {account?.rejectionReason ? <Text style={styles.error}>Reason: {account.rejectionReason}</Text> : null}
              {locked ? <Text style={styles.help}>This account is being created or is linked. Contact support to change its details.</Text> : null}
              {field("Legal business name", "legalBusinessName", "Name on legal records")}
              <Text style={styles.label}>Business type</Text>
              <View style={styles.choices}>
                {businessTypes.map((type) => (
                  <TouchableOpacity key={type} disabled={locked} style={[styles.choice, details.businessType === type && styles.selected]} onPress={() => setDetails((current) => ({ ...current, businessType: type }))}>
                    <Text style={details.businessType === type ? styles.selectedText : styles.choiceText}>{type.replaceAll("_", " ")}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {field("Business email", "email", "name@example.com")}
              {field("Business phone", "phone", "+919876543210")}
              {field("UPI account holder name", "beneficiaryName", "Name registered with your UPI")}
              {field("UPI ID", "upiId", "name@upi")}
              {field(details.businessType === "individual" ? "PAN (optional)" : "Business PAN", "pan", "ABCDE1234F", true)}
              {field("GSTIN (if applicable)", "gst", "GSTIN", true)}
              {field("CIN (if applicable)", "cin", "Company identification number", true)}
              <Text style={styles.help}>Use a VPA linked to an Indian bank account. Registered businesses must provide their applicable business identifiers.</Text>
              <TouchableOpacity onPress={() => void Linking.openURL("https://razorpay.com/terms/")}>
                <Text style={styles.link}>Read Razorpay website terms</Text>
              </TouchableOpacity>
              <Text style={styles.help}>Route service terms may differ; obtain and review the applicable Route terms from Razorpay before accepting.</Text>
              <TouchableOpacity disabled={locked} onPress={() => setDetails((current) => ({ ...current, tncAccepted: !current.tncAccepted }))} accessibilityRole="checkbox" accessibilityState={{ checked: details.tncAccepted }}>
                <Text style={styles.label}>{details.tncAccepted ? "[x]" : "[ ]"} I have read and accept the applicable Razorpay Route service terms and authorize submission of these details.</Text>
              </TouchableOpacity>
              {!locked ? (
                <TouchableOpacity style={styles.button} disabled={saving} onPress={() => void save()}>
                  {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Submit for review</Text>}
                </TouchableOpacity>
              ) : null}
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
  field: { gap: 6 },
  label: { fontWeight: "700", color: "#334155" },
  input: { backgroundColor: "#fff", borderColor: "#CBD5E1", borderWidth: 1, borderRadius: 10, padding: 12, color: "#0F172A" },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  choice: { borderWidth: 1, borderColor: "#CBD5E1", borderRadius: 8, padding: 8 },
  selected: { backgroundColor: "#0B5A47", borderColor: "#0B5A47" },
  choiceText: { color: "#334155" },
  selectedText: { color: "#fff" },
  button: { backgroundColor: "#0B5A47", borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: "#fff", fontWeight: "700" },
  link: { color: "#0B5A47", textDecorationLine: "underline" },
  error: { color: "#B91C1C" },
  message: { color: "#334155", lineHeight: 20 },
});
