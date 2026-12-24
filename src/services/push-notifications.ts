import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import {
  clearPushToken,
  registerPushToken,
} from "@/services/notifications-api";

export const BOOKING_REQUEST_CHANNEL_ID = "booking-requests-alert-v2";
const LEGACY_BOOKING_REQUEST_CHANNEL_ID = "booking-requests";
export const BOOKING_UPDATES_CHANNEL_ID = "booking-updates";

let handlerConfigured = false;
let cachedToken: string | null = null;
let registrationGeneration = 0;
let registrationInFlight: Promise<PushRegistrationResult> | null = null;

export type PushRegistrationResult =
  | "registered"
  | "permission-denied"
  | "channel-blocked"
  | "unsupported"
  | "cancelled";

export function configureNotificationHandler() {
  if (handlerConfigured) return;
  handlerConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

async function ensureAndroidChannel() {
  if (Platform.OS !== "android") return false;

  const [legacy, current] = await Promise.all([
    Notifications.getNotificationChannelAsync(LEGACY_BOOKING_REQUEST_CHANNEL_ID),
    Notifications.getNotificationChannelAsync(BOOKING_REQUEST_CHANNEL_ID),
  ]);
  const useAlertChannel = !!current || !legacy ||
    (legacy.importance >= Notifications.AndroidImportance.HIGH && legacy.sound === "default");
  if (useAlertChannel) {
    await Notifications.setNotificationChannelAsync(BOOKING_REQUEST_CHANNEL_ID, {
      name: "New booking alerts",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 500, 250, 500, 250, 500],
      sound: "booking_alert.wav",
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    });
  }

  await Notifications.setNotificationChannelAsync(BOOKING_UPDATES_CHANNEL_ID, {
    name: "Booking updates",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  return useAlertChannel;
}

export function registerBarberPushNotifications(
  requestPermission = true,
  devicePushToken?: Notifications.DevicePushToken,
): Promise<PushRegistrationResult> {
  if (registrationInFlight) return registrationInFlight;
  const generation = registrationGeneration;
  const pending = registerPush(requestPermission, generation, devicePushToken);
  registrationInFlight = pending;
  void pending.finally(() => {
    if (registrationInFlight === pending) registrationInFlight = null;
  }).catch(() => undefined);
  return pending;
}

async function registerPush(
  requestPermission: boolean,
  generation: number,
  devicePushToken?: Notifications.DevicePushToken,
): Promise<PushRegistrationResult> {
  configureNotificationHandler();

  if (Platform.OS === "web") {
    return "unsupported";
  }

  const useAlertChannel = await ensureAndroidChannel();

  let permission = await Notifications.getPermissionsAsync();
  if (permission.status !== "granted" && requestPermission && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (permission.status !== "granted") {
    return "permission-denied";
  }

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ??
    Constants.easConfig?.projectId;
  if (!projectId || typeof projectId !== "string") {
    throw new Error("Push notifications are not configured for this app.");
  }

  const tokenResult = await Notifications.getExpoPushTokenAsync({
    projectId,
    ...(devicePushToken ? { devicePushToken } : {}),
  });
  if (generation !== registrationGeneration) return "cancelled";
  cachedToken = tokenResult.data;
  await registerPushToken(tokenResult.data, useAlertChannel);
  if (generation !== registrationGeneration) return "cancelled";

  if (Platform.OS === "android") {
    const channels = await Promise.all([
      Notifications.getNotificationChannelAsync(useAlertChannel ? BOOKING_REQUEST_CHANNEL_ID : LEGACY_BOOKING_REQUEST_CHANNEL_ID),
      Notifications.getNotificationChannelAsync(BOOKING_UPDATES_CHANNEL_ID),
    ]);
    if (channels.some((channel) => channel?.importance === Notifications.AndroidImportance.NONE)) {
      return "channel-blocked";
    }
  }
  return "registered";
}

export async function unregisterBarberPushNotifications() {
  registrationGeneration += 1;
  if (registrationInFlight) {
    try {
      await registrationInFlight;
    } catch (error) {
      console.error("Could not complete push registration before sign-out:", error instanceof Error ? error.message : String(error));
    }
  }
  const token = cachedToken;
  cachedToken = null;
  try {
    if (token) {
      await clearPushToken(token);
    } else {
      await clearPushToken();
    }
  } catch (error) {
    console.error("Could not unregister push notifications on sign-out:", error instanceof Error ? error.message : String(error));
  }
}

export function getNotificationHref(
  notification: Notifications.Notification,
): string | null {
  const data = notification.request.content.data as
    | { href?: unknown; url?: unknown }
    | undefined;
  if (typeof data?.href === "string" && data.href.trim()) {
    return data.href;
  }
  if (typeof data?.url === "string" && data.url.trim()) {
    return data.url;
  }
  return null;
}
