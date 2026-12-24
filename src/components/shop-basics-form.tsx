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

import { BarberCountPicker } from "@/components/barber-count-picker";
import { StateCityPicker } from "@/components/state-city-picker";
import { updateMyShop, type CurrentUserResponse } from "@/services/auth-api";
import { createMyShop, getShopsErrorMessage } from "@/services/shops-api";
import { phoneValidationError, sanitizePhoneInput } from "@/utils/phone";
import { takePendingRegistrationQr } from "@/utils/registration-qr";

type Props = {
  profile: CurrentUserResponse;
  onSaved: () => Promise<void>;
};

export function ShopBasicsForm({ profile, onSaved }: Props) {
  const router = useRouter();
  const shop = profile.shop;
  const [name, setName] = useState(shop?.name ?? "");
  const [description, setDescription] = useState(shop?.description ?? "");
  const [phone, setPhone] = useState(shop?.phone ?? profile.phone ?? "");
  const [address, setAddress] = useState(shop?.address ?? "");
  const [city, setCity] = useState(shop?.city ?? "");
  const [state, setState] = useState(shop?.state ?? "");
  const [pincode, setPincode] = useState(shop?.pincode ?? "");
  const [barberCount, setBarberCount] = useState(shop?.barberCount ?? 1);
  const [qrPayload, setQrPayload] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  useFocusEffect(
    useCallback(() => {
      const scanned = takePendingRegistrationQr();
      if (scanned) setQrPayload(scanned);
    }, []),
  );

  async function save() {
    if (submitting.current) return;
    setError("");
    const nextPhone = sanitizePhoneInput(phone);
    if (
      !name.trim() ||
      !address.trim() ||
      !city.trim() ||
      !state.trim() ||
      !pincode.trim()
    ) {
      setError("Enter the shop name, address, state, city and pincode.");
      return;
    }
    const phoneError = phoneValidationError(nextPhone, { required: true });
    if (phoneError) {
      setError(phoneError);
      return;
    }

    submitting.current = true;
    setSaving(true);
    try {
      const details = {
        name: name.trim(),
        description: description.trim(),
        phone: nextPhone,
        address: address.trim(),
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
        barberCount,
      };
      if (shop) {
        await updateMyShop(details);
      } else {
        await createMyShop({
          ...details,
          ...(profile.email ? { email: profile.email } : {}),
          ...(qrPayload ? { qrPayload } : {}),
        });
      }
      await onSaved();
    } catch (saveError: unknown) {
      setError(
        getShopsErrorMessage(
          saveError,
          "Could not save shop details. Please try again.",
        ),
      );
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <View style={styles.form}>
      <Text style={styles.label}>Shop name</Text>
      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder="Shop name"
        editable={!saving}
        accessibilityLabel="Shop name"
      />
      <Text style={styles.label}>Description (optional)</Text>
      <TextInput
        style={styles.input}
        value={description}
        onChangeText={setDescription}
        placeholder="Shop description"
        editable={!saving}
        accessibilityLabel="Shop description"
      />
      <Text style={styles.label}>Shop phone</Text>
      <TextInput
        style={styles.input}
        value={phone}
        onChangeText={(value) => setPhone(sanitizePhoneInput(value))}
        placeholder="10-digit mobile number"
        keyboardType="number-pad"
        maxLength={10}
        editable={!saving}
        accessibilityLabel="Shop phone"
      />
      <Text style={styles.label}>Address</Text>
      <TextInput
        style={styles.input}
        value={address}
        onChangeText={setAddress}
        placeholder="Street address"
        editable={!saving}
        accessibilityLabel="Shop address"
      />
      <StateCityPicker
        state={state}
        city={city}
        disabled={saving}
        labelStyle={styles.label}
        inputStyle={styles.input}
        onChange={(next) => {
          setState(next.state);
          setCity(next.city);
        }}
      />
      <Text style={styles.label}>Pincode</Text>
      <TextInput
        style={styles.input}
        value={pincode}
        onChangeText={setPincode}
        placeholder="Pincode"
        keyboardType="number-pad"
        editable={!saving}
        accessibilityLabel="Pincode"
      />
      <BarberCountPicker
        value={barberCount}
        onChange={setBarberCount}
        disabled={saving}
        labelStyle={styles.label}
      />
      {!shop ? (
        <TouchableOpacity
          onPress={() => router.push("/barber/scan-registration-qr")}
          disabled={saving}
          accessibilityRole="button"
        >
          <Text style={styles.link}>
            {qrPayload
              ? "Registration QR linked · rescan"
              : "Scan registration QR (optional)"}
          </Text>
        </TouchableOpacity>
      ) : null}
      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <TouchableOpacity
        style={[styles.button, saving && styles.disabled]}
        onPress={() => void save()}
        disabled={saving}
        accessibilityRole="button"
      >
        {saving ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.buttonText}>Save shop details</Text>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 8, marginBottom: 12, paddingHorizontal: 2 },
  label: { color: "#334155", fontSize: 13, fontWeight: "700" },
  input: {
    borderWidth: 1,
    borderColor: "#CBD5E1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "#fff",
    color: "#0F172A",
  },
  link: { color: "#0B5A47", fontWeight: "700", paddingVertical: 8 },
  error: { color: "#B91C1C" },
  button: {
    backgroundColor: "#0B5A47",
    borderRadius: 10,
    padding: 12,
    alignItems: "center",
  },
  buttonText: { color: "#fff", fontWeight: "700" },
  disabled: { opacity: 0.6 },
});
