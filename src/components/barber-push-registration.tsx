import * as Notifications from "expo-notifications";
import { router, useRootNavigationState } from "expo-router";
import { useEffect, useRef } from "react";
import { AppState, Platform } from "react-native";

import { useSession } from "@/context/session-provider";
import {
  configureNotificationHandler,
  getNotificationHref,
  registerBarberPushNotifications,
} from "@/services/push-notifications";

/**
 * Registers Expo push for signed-in users and routes
 * notification taps to the screen named in the notification.
 */
export function BarberPushRegistration() {
  const { session, user } = useSession();
  const navigationState = useRootNavigationState();
  const handledResponse = useRef<{ id: string; at: number } | null>(null);
  const canReceivePush = user?.role === "BARBER" || user?.role === "CUSTOMER" || user?.role === "ADMIN";

  useEffect(() => {
    configureNotificationHandler();
  }, []);

  useEffect(() => {
    // expo-notifications response APIs are not available on web.
    if (Platform.OS === "web" || !session || !canReceivePush) return;

    const register = (requestPermission: boolean, token?: Notifications.DevicePushToken) => {
      void registerBarberPushNotifications(requestPermission, token).catch((error: unknown) => {
        console.error("Could not register push notifications:", error instanceof Error ? error.message : String(error));
      });
    };
    register(true);
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") register(false);
    });
    const tokenListener = Notifications.addPushTokenListener((token) => register(false, token));
    return () => {
      appState.remove();
      tokenListener.remove();
    };
  }, [session, canReceivePush]);

  useEffect(() => {
    if (Platform.OS === "web" || !session || !canReceivePush || !navigationState?.key) return;
    const open = (response: Notifications.NotificationResponse) => {
      const id = response.notification.request.identifier;
      if (handledResponse.current?.id === id && Date.now() - handledResponse.current.at < 1000) return;
      handledResponse.current = { id, at: Date.now() };
      const href = getNotificationHref(response.notification) ?? "/";
      router.push(href as never);
      Notifications.clearLastNotificationResponse();
    };
    const response = Notifications.getLastNotificationResponse();
    if (response?.notification) open(response);
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [session, canReceivePush, navigationState?.key]);

  return null;
}
