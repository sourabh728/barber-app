import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";

import {
  dismissAppAlert,
  getAppAlertSnapshot,
  registerAppAlertHost,
  subscribeToAppAlerts,
} from "@/utils/app-alert-state";

const appearance = {
  success: { color: "#15803D", background: "#DCFCE7", icon: "checkmark-circle" },
  error: { color: "#DC2626", background: "#FEE2E2", icon: "close-circle" },
  info: { color: "#2563EB", background: "#DBEAFE", icon: "information-circle" },
} as const;

export function AppAlertHost({ priority = 0 }: { priority?: number }) {
  const [id] = useState(() => Symbol("app-alert-host"));
  const { alert, host } = useSyncExternalStore(
    subscribeToAppAlerts,
    getAppAlertSnapshot,
    getAppAlertSnapshot,
  );

  useEffect(() => registerAppAlertHost(id, priority), [id, priority]);

  if (!alert || host !== id) return null;

  const theme = appearance[alert.kind];
  const cancel = alert.buttons.length === 1
    ? alert.buttons[0]
    : alert.buttons.find((button) => button.style === "cancel");

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => {
      if (cancel) dismissAppAlert(alert, cancel);
    }}>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.cardContent}>
            <View style={[styles.iconBackground, { backgroundColor: theme.background }]}>
              <Ionicons name={theme.icon} size={48} color={theme.color} />
            </View>
            <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite">
              {alert.title}
            </Text>
            {alert.message ? (
              <Text style={styles.message}>{alert.message}</Text>
            ) : null}
            {alert.buttons.map((button, index) => {
              const isCancel = button.style === "cancel";
              const color = button.style === "destructive" ? "#DC2626" : theme.color;
              return (
                <TouchableOpacity
                  key={index}
                  style={[styles.button, { backgroundColor: isCancel ? "#F1F5F9" : color }]}
                  onPress={() => dismissAppAlert(alert, button)}
                  accessibilityRole="button"
                >
                  <Text style={[styles.buttonText, isCancel && styles.cancelText]}>
                    {button.text}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "center",
    padding: 24,
    backgroundColor: "rgba(15, 23, 42, 0.6)",
  },
  card: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 420,
    maxHeight: "85%",
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    shadowColor: "#0F172A",
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 12,
  },
  cardContent: { alignItems: "center", padding: 24 },
  iconBackground: {
    width: 82,
    height: 82,
    borderRadius: 41,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 18,
  },
  title: { color: "#0F172A", fontSize: 22, fontWeight: "800", textAlign: "center" },
  message: { color: "#475569", fontSize: 15, lineHeight: 22, textAlign: "center", marginTop: 10, marginBottom: 18 },
  button: {
    width: "100%",
    minHeight: 50,
    marginTop: 8,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  cancelText: { color: "#334155" },
});
