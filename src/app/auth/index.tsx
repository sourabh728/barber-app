import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";

import { useLoginActions } from "@/hooks/use-login-actions";
import { LegalAgreementText } from "@/components/legal-agreement-text";

export default function LoginScreen() {
  const router = useRouter();
  const [passwordLogin, setPasswordLogin] = useState(false);
  const {
    email,
    setEmail,
    password,
    setPassword,
    hidePassword,
    setHidePassword,
    isLoading,
    isEmailLoading,
    isGoogleLoading,
    errorMessage,
    clearError,
    googleRequestReady,
    handleEmailLogin,
    handleGoogleLogin,
  } = useLoginActions();

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAwareScrollView
        style={styles.flex}
        bottomOffset={24}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <LinearGradient colors={["#12121C", "#0D0D15"]} style={styles.card}>
          <Text style={styles.logo}>
            Trim<Text style={styles.logoOrange}>shim</Text>
          </Text>

          <Text style={styles.heading}>Welcome to Trimshim</Text>

          <Text style={styles.subtitle}>
            {passwordLogin
              ? "Enter your email and password to login."
              : "Choose how you would like to continue."}
          </Text>

          {!passwordLogin ? (
            <>
              {(["CUSTOMER", "BARBER"] as const).map((role) => (
                <TouchableOpacity
                  key={role}
                  style={[
                    styles.googleButton,
                    styles.choiceButton,
                    (isLoading || !googleRequestReady) && styles.buttonDisabled,
                  ]}
                  onPress={() => void handleGoogleLogin(role)}
                  disabled={isLoading || !googleRequestReady}
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: isLoading || !googleRequestReady,
                    busy: isGoogleLoading,
                  }}
                >
                  {isGoogleLoading ? (
                    <ActivityIndicator color="#111" />
                  ) : (
                    <>
                      <Ionicons name="logo-google" size={22} color="#EA4335" />
                      <Text style={styles.googleText}>
                        {role === "CUSTOMER"
                          ? "Customer login"
                          : "Barber login"}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[styles.loginButton, styles.choiceButton]}
                onPress={() => {
                  clearError();
                  setPasswordLogin(true);
                }}
                disabled={isLoading}
                accessibilityRole="button"
              >
                <Text style={styles.loginText}>Login with password</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.label}>Email Address</Text>
              <TextInput
                placeholder="you@example.com"
                placeholderTextColor="#777"
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                textContentType="emailAddress"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isLoading}
                returnKeyType="next"
                accessibilityLabel="Email address"
              />

              <Text style={styles.label}>Password</Text>
              <View style={styles.passwordContainer}>
                <TextInput
                  placeholder="Enter password"
                  placeholderTextColor="#777"
                  secureTextEntry={hidePassword}
                  style={styles.passwordInput}
                  value={password}
                  onChangeText={setPassword}
                  autoCapitalize="none"
                  textContentType="password"
                  editable={!isLoading}
                  returnKeyType="done"
                  onSubmitEditing={handleEmailLogin}
                  accessibilityLabel="Password"
                />
                <TouchableOpacity
                  onPress={() => setHidePassword(!hidePassword)}
                  hitSlop={10}
                  disabled={isLoading}
                  accessibilityRole="button"
                  accessibilityLabel={
                    hidePassword ? "Show password" : "Hide password"
                  }
                >
                  <Ionicons
                    name={hidePassword ? "eye-off" : "eye"}
                    color="#aaa"
                    size={22}
                  />
                </TouchableOpacity>
              </View>

              {errorMessage ? (
                <Text style={styles.errorText} accessibilityLiveRegion="polite">
                  {errorMessage}
                </Text>
              ) : null}

              <TouchableOpacity
                onPress={() =>
                  router.push({
                    pathname: "/auth/forgot-password",
                    params: { next: "customer" },
                  })
                }
                disabled={isLoading}
                accessibilityRole="link"
                accessibilityLabel="Forgot password"
              >
                <Text style={styles.forgot}>Forgot Password?</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.loginButton, isLoading && styles.buttonDisabled]}
                onPress={handleEmailLogin}
                activeOpacity={0.8}
                disabled={isLoading}
                accessibilityRole="button"
                accessibilityState={{
                  disabled: isLoading,
                  busy: isEmailLoading,
                }}
              >
                {isEmailLoading ? (
                  <View style={styles.loginButtonContent}>
                    <ActivityIndicator color="#fff" />
                    <Text style={styles.loginText}>Logging In...</Text>
                  </View>
                ) : (
                  <Text style={styles.loginText}>Login</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  clearError();
                  setPasswordLogin(false);
                }}
                disabled={isLoading}
                accessibilityRole="button"
              >
                <Text style={styles.newUser}>Back to login options</Text>
              </TouchableOpacity>
            </>
          )}

          {!passwordLogin && errorMessage ? (
            <Text style={styles.errorText} accessibilityLiveRegion="polite">
              {errorMessage}
            </Text>
          ) : null}

          <LegalAgreementText style={styles.terms} linkStyle={styles.link} />
        </LinearGradient>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#09090F",
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 20,
  },
  card: {
    borderRadius: 25,
    padding: 28,
    borderWidth: 1,
    borderColor: "#232336",
  },
  logo: {
    fontSize: 28,
    fontWeight: "900",
    color: "#fff",
    marginBottom: 40,
  },
  logoOrange: {
    color: "#F6A623",
  },
  heading: {
    color: "#fff",
    fontSize: 34,
    fontWeight: "800",
  },
  subtitle: {
    color: "#8B8BA7",
    marginTop: 10,
    fontSize: 16,
    marginBottom: 36,
    lineHeight: 24,
  },
  googleButton: {
    backgroundColor: "#fff",
    height: 58,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
  },
  googleText: {
    marginLeft: 12,
    color: "#111",
    fontSize: 17,
    fontWeight: "700",
  },
  choiceButton: {
    marginTop: 12,
  },
  label: {
    color: "#fff",
    marginBottom: 8,
    fontWeight: "600",
    fontSize: 14,
  },
  input: {
    backgroundColor: "#1A1A28",
    color: "#fff",
    borderRadius: 12,
    paddingHorizontal: 15,
    height: 54,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: "#232336",
    fontSize: 16,
  },
  passwordContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1A1A28",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#232336",
    paddingHorizontal: 15,
    height: 54,
  },
  passwordInput: {
    flex: 1,
    color: "#fff",
    height: 54,
    fontSize: 16,
  },
  errorText: {
    color: "#FF8A8A",
    marginTop: 12,
    fontSize: 14,
    lineHeight: 20,
  },
  forgot: {
    color: "#F6A623",
    marginTop: 14,
    fontWeight: "700",
    alignSelf: "flex-end",
  },
  loginButton: {
    backgroundColor: "#F6A623",
    height: 58,
    borderRadius: 16,
    justifyContent: "center",
    alignItems: "center",
    marginTop: 26,
  },
  loginButtonContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  loginText: {
    color: "#fff",
    fontSize: 17,
    fontWeight: "800",
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  newUser: {
    marginTop: 22,
    color: "#fff",
    fontWeight: "600",
    textAlign: "center",
    fontSize: 15,
  },
  terms: {
    marginTop: 45,
    color: "#777",
    textAlign: "center",
    fontSize: 13,
    lineHeight: 20,
  },
  link: {
    color: "#F6A623",
    fontWeight: "600",
  },
});
