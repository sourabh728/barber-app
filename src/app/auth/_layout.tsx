import { Stack } from "expo-router";

import { PendingGoogleIdentityProvider } from "@/context/pending-google-identity";

export const unstable_settings = {
  initialRouteName: "index",
};

export default function AuthLayout() {
  return (
    <PendingGoogleIdentityProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="forgot-password" />
        <Stack.Screen name="terms" />
      </Stack>
    </PendingGoogleIdentityProvider>
  );
}
