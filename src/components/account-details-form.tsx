import { useRef, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

import { useSession } from "@/context/session-provider";
import { useTheme } from "@/hooks/use-theme";
import { Colors } from "@/constants/theme";
import {
  loginWithEmail,
  sessionUserFromLogin,
  sessionUserFromMe,
  updateCurrentUser,
  type CurrentUserResponse,
} from "@/services/auth-api";
import { getUpdateProfileErrorMessage } from "@/services/auth-errors";
import { showAppAlert } from "@/utils/app-alert";
import { phoneValidationError, sanitizePhoneInput } from "@/utils/phone";

type Props = {
  profile: CurrentUserResponse;
  onSaved: (profile: CurrentUserResponse) => void;
  light?: boolean;
};

export function AccountDetailsForm({ profile, onSaved, light = false }: Props) {
  const theme = useTheme();
  const colors = light ? Colors.light : theme;
  const { signIn, signOut, updateUser } = useSession();
  const [name, setName] = useState(profile.name ?? "");
  const [phone, setPhone] = useState(profile.phone ?? "");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  async function save() {
    if (submitting.current) return;
    setError("");
    const nextName = name.trim();
    const nextPhone = sanitizePhoneInput(phone);
    if (!nextName) {
      setError("Name is required.");
      return;
    }
    if (!nextPhone && profile.phone) {
      setError("Mobile number is required.");
      return;
    }
    if (nextPhone) {
      const phoneError = phoneValidationError(nextPhone, { required: true });
      if (phoneError) {
        setError(phoneError);
        return;
      }
    }
    if (password && password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (
      nextName === profile.name &&
      nextPhone === (profile.phone ?? "") &&
      !password
    ) {
      setError("Change a detail before saving.");
      return;
    }

    submitting.current = true;
    setSaving(true);
    try {
      const updated = await updateCurrentUser({
        ...(nextName !== profile.name ? { name: nextName } : {}),
        ...(nextPhone && nextPhone !== profile.phone
          ? { phone: nextPhone }
          : {}),
        ...(password ? { password } : {}),
      });
      if (password) {
        try {
          const login = await loginWithEmail(updated.email, password);
          await signIn(login.accessToken, sessionUserFromLogin(login.user));
        } catch {
          await signOut();
          showAppAlert(
            "Password saved",
            "Your password was saved, but your session could not be renewed. Please login again.",
          );
          return;
        }
      } else {
        updateUser(sessionUserFromMe(updated));
      }
      setName(updated.name);
      setPhone(updated.phone ?? "");
      setPassword("");
      onSaved(updated);
    } catch (saveError: unknown) {
      setError(getUpdateProfileErrorMessage(saveError));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <View style={styles.form}>
      <Text style={[styles.label, { color: colors.text }]}>Name</Text>
      <TextInput
        style={[
          styles.input,
          {
            color: colors.text,
            borderColor: colors.border,
            backgroundColor: colors.backgroundCard,
          },
        ]}
        value={name}
        onChangeText={setName}
        placeholder="Your name"
        placeholderTextColor={colors.textSecondary}
        autoCapitalize="words"
        editable={!saving}
        accessibilityLabel="Name"
      />
      <Text style={[styles.label, { color: colors.text }]}>Email ID</Text>
      <TextInput
        style={[
          styles.input,
          {
            color: colors.text,
            borderColor: colors.border,
            backgroundColor: colors.backgroundMuted,
          },
        ]}
        value={profile.email}
        editable={false}
        accessibilityLabel="Email ID"
      />
      <Text style={[styles.label, { color: colors.text }]}>Mobile number</Text>
      <TextInput
        style={[
          styles.input,
          {
            color: colors.text,
            borderColor: colors.border,
            backgroundColor: colors.backgroundCard,
          },
        ]}
        value={phone}
        onChangeText={(value) => setPhone(sanitizePhoneInput(value))}
        placeholder="10-digit mobile number"
        placeholderTextColor={colors.textSecondary}
        keyboardType="number-pad"
        maxLength={10}
        editable={!saving}
        accessibilityLabel="Mobile number"
      />
      <Text style={[styles.label, { color: colors.text }]}>
        {profile.hasPassword ? "New password (optional)" : "Set a password"}
      </Text>
      <TextInput
        style={[
          styles.input,
          {
            color: colors.text,
            borderColor: colors.border,
            backgroundColor: colors.backgroundCard,
          },
        ]}
        value={password}
        onChangeText={setPassword}
        placeholder={
          profile.hasPassword
            ? "Leave blank to keep current"
            : "At least 6 characters"
        }
        placeholderTextColor={colors.textSecondary}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        editable={!saving}
        accessibilityLabel={
          profile.hasPassword ? "New password" : "Set a password"
        }
      />
      {error ? (
        <Text
          style={[styles.error, { color: colors.danger }]}
          accessibilityRole="alert"
        >
          {error}
        </Text>
      ) : null}
      <TouchableOpacity
        style={[
          styles.button,
          { backgroundColor: colors.primary },
          saving && styles.disabled,
        ]}
        onPress={() => void save()}
        disabled={saving}
        accessibilityRole="button"
        accessibilityState={{ disabled: saving, busy: saving }}
      >
        {saving ? (
          <ActivityIndicator color={colors.primaryText} />
        ) : (
          <Text style={[styles.buttonText, { color: colors.primaryText }]}>
            Save basic details
          </Text>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 8, marginTop: 10, marginBottom: 12 },
  label: { fontSize: 13, fontWeight: "700" },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  error: { fontSize: 13 },
  button: { borderRadius: 10, padding: 12, alignItems: "center" },
  buttonText: { fontWeight: "700" },
  disabled: { opacity: 0.6 },
});
