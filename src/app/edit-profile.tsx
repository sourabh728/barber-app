import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { useSession } from "@/context/session-provider";
import { showAppAlert } from "@/utils/app-alert";
import { StateCityPicker } from "@/components/state-city-picker";
import { BarberCountPicker } from "@/components/barber-count-picker";
import type { AppColors } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  fetchCurrentUser,
  loginWithEmail,
  sessionUserFromLogin,
  sessionUserFromMe,
  updateCurrentUser,
  updateMyShop,
  uploadProfilePhoto,
  uploadShopPhoto,
  type CurrentUserResponse,
} from "@/services/auth-api";
import { getUpdateProfileErrorMessage } from "@/services/auth-errors";
import {
  phoneValidationError,
  sanitizePhoneInput,
} from "@/utils/phone";
import { profileImageSource, shopImageSource } from "@/utils/media";

type FormState = {
  name: string;
  email: string;
  phone: string;
  password: string;
  hasPassword: boolean;
  hasShop: boolean;
  photoUrl: string | null;
  shopName: string;
  shopDescription: string;
  shopPhone: string;
  shopEmail: string;
  shopAddress: string;
  shopCity: string;
  shopState: string;
  shopPincode: string;
  shopBarberCount: number;
  shopPhotoUrl: string | null;
};

const emptyForm: FormState = {
  name: "",
  email: "",
  phone: "",
  password: "",
  hasPassword: true,
  hasShop: false,
  photoUrl: null,
  shopName: "",
  shopDescription: "",
  shopPhone: "",
  shopEmail: "",
  shopAddress: "",
  shopCity: "",
  shopState: "",
  shopPincode: "",
  shopBarberCount: 1,
  shopPhotoUrl: null,
};

function formFromProfile(profile: CurrentUserResponse): FormState {
  const shop = profile.shop;
  return {
    name: profile.name ?? "",
    email: profile.email ?? "",
    phone: profile.phone ?? "",
    password: "",
    hasPassword: profile.hasPassword,
    hasShop: Boolean(shop),
    photoUrl: profile.photoUrl ?? null,
    shopName: shop?.name ?? "",
    shopDescription: shop?.description ?? "",
    shopPhone: shop?.phone ?? "",
    shopEmail: shop?.email ?? "",
    shopAddress: shop?.address ?? "",
    shopCity: shop?.city ?? "",
    shopState: shop?.state ?? "",
    shopPincode: shop?.pincode ?? "",
    shopBarberCount: shop?.barberCount ?? 1,
    shopPhotoUrl: shop?.photoUrl ?? null,
  };
}

async function pickImage(aspect: [number, number]) {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    showAppAlert(
      "Permission needed",
      "Allow photo library access to upload a picture.",
    );
    return null;
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect,
    quality: 0.85,
  });

  if (result.canceled || !result.assets[0]?.uri) {
    return null;
  }

  return result.assets[0].uri;
}

export default function EditProfileScreen() {
  const router = useRouter();
  const colors = useTheme();
  // Build styles each render — avoids stale Fast Refresh / compiler edge cases
  // that previously left FieldLabel referencing an out-of-scope `styles`.
  const styles = createEditProfileStyles(colors);
  const { user, updateUser, signIn, signOut } = useSession();
  const isBarber = user?.role === "BARBER";

  const [form, setForm] = useState<FormState>(emptyForm);
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isUploadingShopPhoto, setIsUploadingShopPhoto] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [hidePassword, setHidePassword] = useState(true);

  const setField = useCallback(<K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrorMessage("");
    setSuccessMessage("");
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadProfile() {
      setIsLoadingProfile(true);
      setErrorMessage("");

      try {
        const profile = await fetchCurrentUser();
        if (!cancelled) {
          setForm(formFromProfile(profile));
          updateUser(sessionUserFromMe(profile));
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(getUpdateProfileErrorMessage(error));
        }
      } finally {
        if (!cancelled) {
          setIsLoadingProfile(false);
        }
      }
    }

    void loadProfile();

    return () => {
      cancelled = true;
    };
    // Load once on mount. updateUser is stable; including it would be fine,
    // but we intentionally avoid refetch loops if session identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only fetch
  }, []);

  const handlePickProfilePhoto = async () => {
    setErrorMessage("");
    setSuccessMessage("");
    const uri = await pickImage([1, 1]);
    if (!uri) return;

    setIsUploadingPhoto(true);
    try {
      const profile = await uploadProfilePhoto(uri);
      setForm(formFromProfile(profile));
      updateUser(sessionUserFromMe(profile));
      setSuccessMessage("Profile photo updated.");
    } catch (error) {
      setErrorMessage(getUpdateProfileErrorMessage(error));
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handlePickShopPhoto = async () => {
    setErrorMessage("");
    setSuccessMessage("");
    const uri = await pickImage([4, 3]);
    if (!uri) return;

    setIsUploadingShopPhoto(true);
    try {
      const shop = await uploadShopPhoto(uri);
      setForm((prev) => ({ ...prev, shopPhotoUrl: shop.photoUrl }));
      setSuccessMessage("Shop photo updated.");
    } catch (error) {
      setErrorMessage(getUpdateProfileErrorMessage(error));
    } finally {
      setIsUploadingShopPhoto(false);
    }
  };

  const handleUpdate = async () => {
    setErrorMessage("");
    setSuccessMessage("");

    const name = form.name.trim();
    const email = form.email.trim();
    const phone = sanitizePhoneInput(form.phone);
    const shopPhone = sanitizePhoneInput(form.shopPhone);
    const password = form.password;

    if (!name) {
      setErrorMessage("Name is required.");
      return;
    }

    if (!email) {
      setErrorMessage("Email is required.");
      return;
    }

    const phoneError = phoneValidationError(phone);
    if (phoneError) {
      setErrorMessage(phoneError);
      return;
    }

    if (!phone) {
      setErrorMessage("Mobile number is required.");
      return;
    }

    if (!form.hasPassword && !password) {
      setErrorMessage("Set a password to complete your account.");
      return;
    }

    if (password && password.length < 6) {
      setErrorMessage("Password must be at least 6 characters.");
      return;
    }

    if (isBarber && form.hasShop) {
      const shopPhoneError = phoneValidationError(shopPhone, {
        label: "Shop phone",
      });
      if (shopPhoneError) {
        setErrorMessage(shopPhoneError);
        return;
      }

      const requiredShop = [
        form.shopName.trim(),
        form.shopAddress.trim(),
        form.shopCity.trim(),
        form.shopState.trim(),
        form.shopPincode.trim(),
      ];

      if (requiredShop.some((value) => !value)) {
        setErrorMessage(
          "Shop name, address, city, state, and pincode are required.",
        );
        return;
      }
    }

    setIsSaving(true);

    try {
      const userPayload = {
        name,
        email,
        phone: phone || undefined,
        ...(password ? { password } : {}),
      };

      const updatedProfile = await updateCurrentUser(userPayload);
      if (password) {
        try {
          const login = await loginWithEmail(updatedProfile.email, password);
          await signIn(login.accessToken, sessionUserFromLogin(login.user));
        } catch {
          await signOut();
          showAppAlert(
            "Password saved",
            "Your password was saved, but your session could not be renewed. Please login again.",
          );
          return;
        }
      }

      if (isBarber && form.hasShop) {
        await updateMyShop({
          name: form.shopName.trim(),
          description: form.shopDescription.trim() || undefined,
          phone: shopPhone || undefined,
          email: form.shopEmail.trim() || undefined,
          address: form.shopAddress.trim(),
          city: form.shopCity.trim(),
          state: form.shopState.trim(),
          pincode: form.shopPincode.trim(),
          barberCount: form.shopBarberCount,
        });
      }

      const refreshed =
        isBarber && form.hasShop ? await fetchCurrentUser() : updatedProfile;
      setForm(formFromProfile(refreshed));
      updateUser(sessionUserFromMe(refreshed));
      setSuccessMessage("Profile updated successfully.");
    } catch (error) {
      setErrorMessage(getUpdateProfileErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const busy = isSaving || isUploadingPhoto || isUploadingShopPhoto;

  return (
    <SafeAreaView style={styles.container}>
        <KeyboardAwareScrollView
          style={styles.flex}
          bottomOffset={24}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <LinearGradient colors={[colors.backgroundCard, colors.background]} style={styles.card}>
            <View style={styles.headerRow}>
              <TouchableOpacity
                style={styles.backButton}
                onPress={() => router.back()}
                accessibilityRole="button"
                accessibilityLabel="Go back"
                disabled={busy}
              >
                <Ionicons name="chevron-back" size={22} color={colors.text} />
              </TouchableOpacity>
              <Text style={styles.heading}>Edit Profile</Text>
              <View style={styles.headerSpacer} />
            </View>

            <Text style={styles.subtitle}>
              {isBarber && form.hasShop
                ? "Update your account and shop details."
                : "Update your account details."}
            </Text>

            {isLoadingProfile ? (
              <ActivityIndicator color="#F97316" style={styles.loader} />
            ) : (
              <>
                <Text style={styles.sectionTitle}>Account</Text>

                <View style={styles.photoBlock}>
                  <Image
                    source={profileImageSource(form.photoUrl)}
                    style={styles.profilePhoto}
                  />
                  <TouchableOpacity
                    style={[
                      styles.photoButton,
                      isUploadingPhoto && styles.buttonDisabled,
                    ]}
                    onPress={() => {
                      void handlePickProfilePhoto();
                    }}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel="Change profile photo"
                  >
                    {isUploadingPhoto ? (
                      <ActivityIndicator color="#111" />
                    ) : (
                      <>
                        <Ionicons name="camera-outline" size={16} color="#111" />
                        <Text style={styles.photoButtonText}>
                          {form.photoUrl ? "Change photo" : "Upload photo"}
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                </View>

                <Text style={styles.label}>Name</Text>
                <TextInput
                  style={styles.input}
                  value={form.name}
                  onChangeText={(value) => setField("name", value)}
                  placeholder="Your name"
                  placeholderTextColor="#777"
                  editable={!busy}
                  autoCapitalize="words"
                />

                <Text style={styles.label}>Email</Text>
                <TextInput
                  style={styles.input}
                  value={form.email}
                  onChangeText={(value) => setField("email", value)}
                  placeholder="you@example.com"
                  placeholderTextColor="#777"
                  editable={!busy}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                <Text style={styles.label}>Phone</Text>
                <TextInput
                  style={styles.input}
                  value={form.phone}
                  onChangeText={(value) =>
                    setField("phone", sanitizePhoneInput(value))
                  }
                  placeholder="10-digit mobile number"
                  placeholderTextColor="#777"
                  editable={!busy}
                  keyboardType="number-pad"
                  maxLength={10}
                />

                <Text style={styles.label}>
                  {form.hasPassword ? "New password (optional)" : "Set a password"}
                </Text>
                <View style={styles.passwordContainer}>
                  <TextInput
                    style={styles.passwordInput}
                    value={form.password}
                    onChangeText={(value) => setField("password", value)}
                    placeholder={form.hasPassword ? "Leave blank to keep current" : "At least 6 characters"}
                    placeholderTextColor="#777"
                    editable={!busy}
                    secureTextEntry={hidePassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity
                    onPress={() => setHidePassword((prev) => !prev)}
                    accessibilityRole="button"
                    accessibilityLabel={
                      hidePassword ? "Show password" : "Hide password"
                    }
                  >
                    <Ionicons
                      name={hidePassword ? "eye-off-outline" : "eye-outline"}
                      size={20}
                      color="#8B8BA7"
                    />
                  </TouchableOpacity>
                </View>

                {isBarber && form.hasShop ? (
                  <>
                    <Text style={[styles.sectionTitle, styles.sectionSpacing]}>
                      Shop
                    </Text>

                    <View style={styles.photoBlock}>
                      <Image
                        source={shopImageSource(form.shopPhotoUrl)}
                        style={styles.shopPhoto}
                      />
                      <TouchableOpacity
                        style={[
                          styles.photoButton,
                          isUploadingShopPhoto && styles.buttonDisabled,
                        ]}
                        onPress={() => {
                          void handlePickShopPhoto();
                        }}
                        disabled={busy}
                        accessibilityRole="button"
                        accessibilityLabel="Change shop photo"
                      >
                        {isUploadingShopPhoto ? (
                          <ActivityIndicator color="#111" />
                        ) : (
                          <>
                            <Ionicons
                              name="image-outline"
                              size={16}
                              color="#111"
                            />
                            <Text style={styles.photoButtonText}>
                              {form.shopPhotoUrl
                                ? "Change shop photo"
                                : "Upload shop photo"}
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    </View>

                    <Text style={styles.label}>Shop name</Text>
                    <TextInput
                      style={styles.input}
                      value={form.shopName}
                      onChangeText={(value) => setField("shopName", value)}
                      placeholder="Shop name"
                      placeholderTextColor="#777"
                      editable={!busy}
                    />

                    <Text style={styles.label}>Description</Text>
                    <TextInput
                      style={[styles.input, styles.multiline]}
                      value={form.shopDescription}
                      onChangeText={(value) =>
                        setField("shopDescription", value)
                      }
                      placeholder="Shop description"
                      placeholderTextColor="#777"
                      editable={!busy}
                      multiline
                      textAlignVertical="top"
                    />

                    <Text style={styles.label}>Shop phone</Text>
                    <TextInput
                      style={styles.input}
                      value={form.shopPhone}
                      onChangeText={(value) =>
                        setField("shopPhone", sanitizePhoneInput(value))
                      }
                      placeholder="10-digit mobile number"
                      placeholderTextColor="#777"
                      editable={!busy}
                      keyboardType="number-pad"
                      maxLength={10}
                    />

                    <Text style={styles.label}>Shop email</Text>
                    <TextInput
                      style={styles.input}
                      value={form.shopEmail}
                      onChangeText={(value) => setField("shopEmail", value)}
                      placeholder="shop@example.com"
                      placeholderTextColor="#777"
                      editable={!busy}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                    />

                    <Text style={styles.label}>Address</Text>
                    <TextInput
                      style={styles.input}
                      value={form.shopAddress}
                      onChangeText={(value) => setField("shopAddress", value)}
                      placeholder="Street address"
                      placeholderTextColor="#777"
                      editable={!busy}
                    />

                    <StateCityPicker
                      state={form.shopState}
                      city={form.shopCity}
                      disabled={busy}
                      labelStyle={styles.label}
                      inputStyle={styles.input}
                      onChange={(next) =>
                        setForm((prev) => ({
                          ...prev,
                          shopState: next.state,
                          shopCity: next.city,
                        }))
                      }
                    />

                    <Text style={styles.label}>Pincode</Text>
                    <TextInput
                      style={styles.input}
                      value={form.shopPincode}
                      onChangeText={(value) => setField("shopPincode", value)}
                      placeholder="Pincode"
                      placeholderTextColor="#777"
                      editable={!busy}
                      keyboardType="number-pad"
                    />

                    <BarberCountPicker
                      value={form.shopBarberCount}
                      onChange={(value) => setField("shopBarberCount", value)}
                      disabled={busy}
                      labelStyle={styles.label}
                    />
                  </>
                ) : null}

                {errorMessage ? (
                  <Text style={styles.errorText}>{errorMessage}</Text>
                ) : null}
                {successMessage ? (
                  <Text style={styles.successText}>{successMessage}</Text>
                ) : null}

                <TouchableOpacity
                  style={[styles.updateButton, busy && styles.buttonDisabled]}
                  onPress={() => {
                    void handleUpdate();
                  }}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy, busy }}
                >
                  {isSaving ? (
                    <ActivityIndicator color="#111" />
                  ) : (
                    <Text style={styles.updateButtonText}>Update</Text>
                  )}
                </TouchableOpacity>
              </>
            )}
          </LinearGradient>
        </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

function createEditProfileStyles(colors: AppColors) {
  return StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },

  flex: {
    flex: 1,
  },

  scrollContent: {
    paddingHorizontal: 20,
    paddingVertical: 16,
  },

  card: {
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 24,
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },

  headerSpacer: {
    width: 40,
  },

  heading: {
    color: colors.text,
    fontSize: 22,
    fontWeight: "700",
  },

  subtitle: {
    color: colors.textSecondary,
    fontSize: 15,
    marginTop: 12,
    marginBottom: 8,
  },

  loader: {
    marginTop: 40,
    marginBottom: 20,
  },

  sectionTitle: {
    color: colors.accent,
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    marginTop: 16,
    marginBottom: 8,
  },

  sectionSpacing: {
    marginTop: 28,
  },

  photoBlock: {
    alignItems: "center",
    gap: 12,
    marginTop: 8,
    marginBottom: 8,
  },

  profilePhoto: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: colors.backgroundMuted,
  },

  shopPhoto: {
    width: "100%",
    height: 140,
    borderRadius: 16,
    backgroundColor: colors.backgroundMuted,
  },

  photoButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 40,
  },

  photoButtonText: {
    color: colors.accentText,
    fontSize: 14,
    fontWeight: "700",
  },

  label: {
    color: colors.textSecondary,
    fontSize: 14,
    marginBottom: 8,
    marginTop: 12,
  },

  input: {
    backgroundColor: colors.backgroundMuted,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 16,
  },

  multiline: {
    minHeight: 96,
  },

  passwordContainer: {
    backgroundColor: colors.backgroundMuted,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
  },

  passwordInput: {
    flex: 1,
    color: colors.text,
    paddingVertical: 14,
    fontSize: 16,
  },

  errorText: {
    color: "#F87171",
    marginTop: 16,
    fontSize: 14,
  },

  successText: {
    color: "#4ADE80",
    marginTop: 16,
    fontSize: 14,
  },

  updateButton: {
    marginTop: 24,
    backgroundColor: colors.accent,
    borderRadius: 16,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
  },

  buttonDisabled: {
    opacity: 0.7,
  },

  updateButtonText: {
    color: colors.accentText,
    fontSize: 17,
    fontWeight: "700",
  },
});
}

