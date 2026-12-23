import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
  useAppearance,
  type AppearancePreference,
} from "@/context/appearance-provider";
import { useTheme } from "@/hooks/use-theme";
import { useSession } from "@/context/session-provider";
import { deleteCurrentAccount } from "@/services/auth-api";
import { getAdminErrorMessage } from "@/services/admin-api";
import { showAppAlert } from "@/utils/app-alert";
import { registerBarberPushNotifications } from "@/services/push-notifications";

const OPTIONS: {
  value: AppearancePreference;
  title: string;
  subtitle: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  {
    value: "light",
    title: "Light",
    subtitle: "Bright home-style screens",
    icon: "sunny-outline",
  },
  {
    value: "dark",
    title: "Dark",
    subtitle: "Dim look like History & Edit Profile",
    icon: "moon-outline",
  },
];

export default function SettingsScreen() {
  const router = useRouter();
  const colors = useTheme();
  const { preference, setPreference } = useAppearance();
  const { user, signOut } = useSession();
  const [deleting, setDeleting] = useState(false);
  const [checkingNotifications, setCheckingNotifications] = useState(false);
  const [notificationStatus, setNotificationStatus] = useState(
    "Enable booking alerts and other app notifications.",
  );

  async function enableNotifications() {
    setCheckingNotifications(true);
    try {
      const result = await registerBarberPushNotifications();
      if (result === "registered") {
        setNotificationStatus("Device registered. Check device sound and notification settings.");
      } else if (result === "permission-denied" || result === "channel-blocked") {
        setNotificationStatus("Notifications are blocked in device settings.");
        showAppAlert(
          "Enable notifications",
          "Allow Trimshim notifications and turn on booking alerts in your device settings.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open settings", onPress: () => {
              void Linking.openSettings().catch(() => {
                showAppAlert("Could not open settings", "Open your device settings and allow notifications for Trimshim.");
              });
            } },
          ],
        );
      } else if (result === "unsupported") {
        setNotificationStatus("Push notifications are available in the mobile app.");
      } else {
        setNotificationStatus("Notification setup was cancelled. Try again.");
      }
    } catch (error) {
      console.error("Could not enable push notifications:", error instanceof Error ? error.message : String(error));
      setNotificationStatus("Could not enable notifications. Check your connection and try again.");
      showAppAlert(
        "Notifications unavailable",
        "Could not register this device for notifications. Check your internet connection and try again. Contact support if it continues.",
      );
    } finally {
      setCheckingNotifications(false);
    }
  }

  function confirmDeleteAccount() {
    showAppAlert(
      "Delete account?",
      user?.role === "BARBER"
        ? "Do you really want to delete your account? Your shops and all their bookings, including active bookings, will be permanently deleted. This cannot be undone."
        : "Do you really want to delete your account? All your bookings, including active bookings, will be permanently deleted. This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setDeleting(true);
              try {
                await deleteCurrentAccount();
                await signOut();
              } catch (error) {
                showAppAlert("Could not delete account", getAdminErrorMessage(error));
              } finally {
                setDeleting(false);
              }
            })();
          },
        },
      ],
    );
  }

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: colors.background }]}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={[
              styles.backButton,
              {
                borderColor: colors.border,
                backgroundColor: colors.backgroundCard,
              },
            ]}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Back to profile"
          >
            <Ionicons name="arrow-back" size={20} color={colors.text} />
          </TouchableOpacity>
          <Text style={[styles.heading, { color: colors.text }]}>Settings</Text>
          <View style={styles.headerSpacer} />
        </View>

        <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>
          Appearance
        </Text>
        <Text style={[styles.sectionHint, { color: colors.textSecondary }]}>
          Choose how Trimshim looks. Light is the default.
        </Text>

        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          {OPTIONS.map((option, index) => {
            const selected = preference === option.value;
            return (
              <TouchableOpacity
                key={option.value}
                style={[
                  styles.optionRow,
                  index < OPTIONS.length - 1
                    ? {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.border,
                      }
                    : null,
                ]}
                onPress={() => setPreference(option.value)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${option.title} appearance`}
              >
                <View
                  style={[
                    styles.optionIcon,
                    {
                      backgroundColor: selected
                        ? colors.backgroundSelected
                        : colors.backgroundMuted,
                    },
                  ]}
                >
                  <Ionicons
                    name={option.icon}
                    size={22}
                    color={selected ? colors.primary : colors.textSecondary}
                  />
                </View>
                <View style={styles.optionCopy}>
                  <Text style={[styles.optionTitle, { color: colors.text }]}>
                    {option.title}
                  </Text>
                  <Text
                    style={[
                      styles.optionSubtitle,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {option.subtitle}
                  </Text>
                </View>
                <View
                  style={[
                    styles.radioOuter,
                    {
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}
                >
                  {selected ? (
                    <View
                      style={[
                        styles.radioInner,
                        { backgroundColor: colors.primary },
                      ]}
                    />
                  ) : null}
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
        {Platform.OS !== "web" ? (
          <>
            <Text style={[styles.sectionLabel, { color: colors.textSecondary, marginTop: 28 }]}>
              Notifications
            </Text>
            <TouchableOpacity
              style={[styles.card, styles.optionRow, { backgroundColor: colors.backgroundCard, borderColor: colors.border }]}
              onPress={() => void enableNotifications()}
              disabled={checkingNotifications}
              accessibilityRole="button"
              accessibilityLabel="Enable notifications"
            >
              <View style={[styles.optionIcon, { backgroundColor: colors.backgroundMuted }]}>
                <Ionicons name="notifications-outline" size={22} color={colors.primary} />
              </View>
              <View style={styles.optionCopy}>
                <Text style={[styles.optionTitle, { color: colors.text }]}>Enable notifications</Text>
                <Text style={[styles.optionSubtitle, { color: colors.textSecondary }]}>{notificationStatus}</Text>
              </View>
              {checkingNotifications ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />}
            </TouchableOpacity>
          </>
        ) : null}
        {user && user.role !== "ADMIN" ? (
          <>
            <Text style={[styles.sectionLabel, { color: colors.textSecondary, marginTop: 28 }]}>
              Account
            </Text>
            <TouchableOpacity
              style={[styles.card, styles.optionRow, { backgroundColor: colors.backgroundCard, borderColor: colors.border }]}
              onPress={confirmDeleteAccount}
              disabled={deleting}
              accessibilityRole="button"
              accessibilityLabel="Delete my account"
            >
              <View style={[styles.optionIcon, { backgroundColor: colors.backgroundMuted }]}>
                <Ionicons name="trash-outline" size={22} color="#B91C1C" />
              </View>
              <View style={styles.optionCopy}>
                <Text style={[styles.optionTitle, { color: "#B91C1C" }]}>Delete my account</Text>
                <Text style={[styles.optionSubtitle, { color: colors.textSecondary }]}>Permanently delete your account and bookings</Text>
              </View>
              {deleting ? <ActivityIndicator color="#B91C1C" /> : <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />}
            </TouchableOpacity>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 24,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerSpacer: {
    width: 40,
  },
  heading: {
    fontSize: 20,
    fontWeight: "700",
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  sectionHint: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 14,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
  },
  optionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 14,
  },
  optionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  optionCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  optionTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  optionSubtitle: {
    fontSize: 13,
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radioInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
});
