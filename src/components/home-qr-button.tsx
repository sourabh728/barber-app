import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { StyleSheet, TouchableOpacity } from "react-native";

import { showAppAlert } from "@/utils/app-alert";

type Props =
  | { role: "CUSTOMER"; color: string; serviceBookingId: string | null }
  | { role: "BARBER"; color: string; shopMissing: boolean; onSetupShop: () => void };

export function HomeQrButton(props: Props) {
  const router = useRouter();

  const openMenu = () => {
    if (props.role === "CUSTOMER") {
      showAppAlert("QR options", "Scan a shop QR or show your service QR.", [
        { text: "Scan shop QR", onPress: () => router.push("/scan-shop-qr") },
        {
          text: "Show my service QR",
          onPress: () => {
            if (props.serviceBookingId) {
              router.push({
                pathname: "/service-start-qr",
                params: { id: props.serviceBookingId },
              });
            } else {
              router.push("/history");
            }
          },
        },
        { text: "Cancel", style: "cancel" },
      ]);
      return;
    }

    showAppAlert("QR options", "Scan a service QR or show your shop QR.", [
      { text: "Scan service QR", onPress: () => router.push("/barber/scan-service-qr") },
      {
        text: props.shopMissing ? "Set up shop for QR" : "Show shop QR",
        onPress: () => {
          if (props.shopMissing) props.onSetupShop();
          else router.push("/barber/shop-qr");
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);
  };

  return (
    <TouchableOpacity
      style={styles.button}
      onPress={openMenu}
      accessibilityRole="button"
      accessibilityLabel="QR options"
      accessibilityHint="Open scanner or show your QR code"
    >
      <Ionicons name="qr-code-outline" size={25} color={props.color} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
});
