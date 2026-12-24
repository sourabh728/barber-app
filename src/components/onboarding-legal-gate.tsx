import { Ionicons } from "@expo/vector-icons";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import {
  ActivityIndicator,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useSession } from "@/context/session-provider";
import {
  acceptLegalConsent,
  fetchLegalConsent,
  type LegalConsentStatus,
} from "@/services/legal-consent-api";

export function OnboardingLegalGate({ children }: PropsWithChildren) {
  const { user, signOut } = useSession();
  const [status, setStatus] = useState<LegalConsentStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checked, setChecked] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const submitting = useRef(false);

  const load = useCallback(() => {
    const id = ++requestId.current;
    void fetchLegalConsent()
      .then((result) => {
        if (requestId.current === id) setStatus(result);
      })
      .catch(() => {
        if (requestId.current === id)
          setError(
            "Could not load the terms. Check your connection and try again.",
          );
      })
      .finally(() => {
        if (requestId.current === id) setLoading(false);
      });
  }, []);

  const reload = () => {
    setStatus(null);
    setChecked(false);
    setExpanded(false);
    setLoading(true);
    setError("");
    void load();
  };

  useEffect(() => {
    if (user?.id) void load();
    return () => {
      requestId.current += 1;
    };
  }, [load, user?.id]);

  const accept = async () => {
    if (!status?.required || !checked || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      await acceptLegalConsent(status.document.version);
      setStatus({ required: false });
    } catch {
      setError(
        "Could not save your consent. Please reload the terms and try again.",
      );
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  if (status && !status.required) return <>{children}</>;

  return (
    <Modal visible animationType="fade" onRequestClose={() => {}}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <Text style={styles.title}>
            {status?.required && status.document.role === "BARBER"
              ? "Barber terms & conditions"
              : "Terms & conditions"}
          </Text>
        </View>
        <ScrollView
          style={styles.termsScroll}
          contentContainerStyle={styles.content}
          alwaysBounceVertical={false}
          showsVerticalScrollIndicator={expanded}
        >
          {loading ? (
            <ActivityIndicator color="#0B5A47" />
          ) : status?.required ? (
            <>
              <Text style={styles.intro}>
                Please review and accept before continuing.
              </Text>
              <TouchableOpacity
                onPress={() => setExpanded((value) => !value)}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
              >
                <Text style={styles.link}>{expanded ? "Show less" : "Know more"}</Text>
              </TouchableOpacity>
              {status.document.terms.map((term) => (
                <View key={term.title} style={styles.term}>
                  <Text style={styles.heading}>{term.title}</Text>
                  {expanded ? <Text style={styles.body}>{term.body}</Text> : null}
                </View>
              ))}
              <TouchableOpacity
                onPress={() => {
                  void Linking.openURL(status.document.privacyUrl).catch(() => {
                    setError(
                      "Could not open the Privacy Policy. Please try again.",
                    );
                  });
                }}
                accessibilityRole="link"
              >
                <Text style={styles.link}>Read Privacy Policy</Text>
              </TouchableOpacity>
            </>
          ) : null}
        </ScrollView>
        <View style={styles.footer}>
          {status?.required ? (
            <>
              <TouchableOpacity
                style={styles.checkboxRow}
                onPress={() => setChecked((value) => !value)}
                disabled={saving}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: saving }}
              >
                <Ionicons
                  name={checked ? "checkbox" : "square-outline"}
                  size={28}
                  color="#0B5A47"
                />
                <Text style={styles.agreement}>
                  I agree to the Terms & Conditions and Privacy Policy.
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, (!checked || saving) && styles.disabled]}
                disabled={!checked || saving}
                onPress={() => void accept()}
                accessibilityRole="button"
              >
                {saving ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.buttonText}>Accept & Continue</Text>
                )}
              </TouchableOpacity>
            </>
          ) : null}
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {!loading && error ? (
            <TouchableOpacity
              style={styles.retry}
              onPress={reload}
              disabled={saving}
              accessibilityRole="button"
            >
              <Text style={styles.link}>Reload terms</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={styles.retry}
            disabled={saving}
            onPress={() => {
              void signOut().catch(() =>
                setError("Could not sign out. Please try again."),
              );
            }}
            accessibilityRole="button"
          >
            <Text style={styles.link}>Sign out</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F5F8F6" },
  header: { paddingHorizontal: 24, paddingTop: 20, paddingBottom: 8 },
  termsScroll: { flex: 1 },
  content: { paddingHorizontal: 24, paddingVertical: 8, gap: 10 },
  title: { color: "#0F172A", fontSize: 24, fontWeight: "800" },
  intro: { color: "#334155", fontSize: 15 },
  term: { gap: 4 },
  heading: { color: "#0B5A47", fontWeight: "700", fontSize: 16 },
  body: { color: "#334155", fontSize: 15, lineHeight: 22, flexShrink: 1 },
  agreement: { color: "#1E293B", fontSize: 16, lineHeight: 23, fontWeight: "700", flexShrink: 1 },
  link: {
    color: "#0B5A47",
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  footer: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 8, gap: 12, backgroundColor: "#F5F8F6" },
  checkboxRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  button: {
    backgroundColor: "#0B5A47",
    borderRadius: 12,
    padding: 15,
    alignItems: "center",
  },
  buttonText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  disabled: { opacity: 0.5 },
  retry: { alignSelf: "center", padding: 8 },
  error: { color: "#B91C1C", lineHeight: 20 },
});
