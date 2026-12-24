import { PLATFORM_ADMIN_EMAIL } from "@/constants/platform-admin";

import { api, LoginResponse } from "./api";

export type AuthRole = "CUSTOMER" | "BARBER" | "ADMIN";
export type GoogleLoginRole = "CUSTOMER" | "BARBER";

export type SessionUser = {
  id: string;
  email: string;
  role: AuthRole;
  name?: string;
  phone?: string | null;
  photoUrl?: string | null;
};

export type ProfileShop = {
  id: string;
  name: string;
  description: string | null;
  phone: string | null;
  email: string | null;
  address: string;
  city: string;
  state: string;
  pincode: string;
  barberCount?: number;
  photoUrl: string | null;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
};

export type CurrentUserResponse = {
  userId: string;
  id: string;
  name: string;
  email: string;
  phone: string | null;
  hasPassword: boolean;
  role: AuthRole;
  photoUrl: string | null;
  createdAt: string;
  updatedAt: string;
  shop: ProfileShop | null;
};

export type RegisterRole = "CUSTOMER" | "BARBER";

export type RegisterPayload = {
  name: string;
  email: string;
  password: string;
  phone?: string;
  /** Defaults to CUSTOMER on the backend when omitted. */
  role?: RegisterRole;
};

export type RegisterBarberPayload = {
  name: string;
  email: string;
  phone: string;
  password: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  barberCount?: number;
  description?: string;
};

export type RegisterResponse = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: AuthRole;
  createdAt: string;
  updatedAt: string;
  requiresEmailVerification?: boolean;
  otp?: {
    email: string;
    expiresInSeconds: number;
    deliveryMode: "smtp" | "console";
  };
};

export type RegisterBarberShop = {
  id: string;
  name: string;
  description: string | null;
  phone: string | null;
  email: string | null;
  address: string;
  city: string;
  state: string;
  pincode: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
};

export type RegisterBarberResponse = RegisterResponse & {
  shop: RegisterBarberShop;
  requiresEmailVerification?: boolean;
};

export type OtpActionResponse = {
  message: string;
  email?: string;
  role?: AuthRole;
  otp?: {
    email: string;
    expiresInSeconds: number;
    deliveryMode: "smtp" | "console";
  };
};

export async function registerWithEmail(payload: RegisterPayload) {
  const response = await api.post<RegisterResponse>("/auth/register", payload);
  return response.data;
}

export async function registerBarber(payload: RegisterBarberPayload) {
  const response = await api.post<RegisterBarberResponse>(
    "/auth/register-barber",
    payload,
  );
  return response.data;
}

export async function loginWithEmail(email: string, password: string) {
  const response = await api.post<LoginResponse>("/auth/login", {
    email,
    password,
  });

  return response.data;
}

export type GoogleAccountLookupResponse =
  | {
      exists: false;
      email: string;
      message: string;
    }
  | {
      exists: true;
      email: string;
      role: AuthRole;
    };

export async function lookupAccountByGoogle(idToken: string) {
  const response = await api.post<GoogleAccountLookupResponse>(
    "/auth/forgot-password/google",
    { idToken },
  );
  return response.data;
}

export async function resetPasswordWithGoogle(
  idToken: string,
  newPassword: string,
) {
  const response = await api.post<{ message: string; email: string }>(
    "/auth/reset-password/google",
    { idToken, newPassword },
  );
  return response.data;
}

export async function loginWithGoogleIdToken(
  idToken: string,
  role: GoogleLoginRole = "CUSTOMER",
) {
  const response = await api.post<LoginResponse>("/auth/google", {
    idToken,
    role,
  });

  return response.data;
}

export type GoogleSignInResponse =
  | { found: true; accessToken: string; user: LoginResponse["user"] }
  | { found: false; email: string; name?: string };

export async function signInWithGoogleIdToken(idToken: string) {
  const response = await api.post<GoogleSignInResponse>("/auth/google/sign-in", {
    idToken,
  });
  return response.data;
}

export async function signInOrRegisterWithGoogle(idToken: string, role: GoogleLoginRole) {
  const response = await api.post<LoginResponse>("/auth/google/role-login", {
    idToken,
    role,
  });
  return response.data;
}

export async function fetchCurrentUser() {
  const response = await api.get<CurrentUserResponse>("/auth/me");
  return response.data;
}

export async function deleteCurrentAccount() {
  await api.delete("/auth/me");
}

export type UpdateProfilePayload = {
  name?: string;
  email?: string;
  phone?: string;
  password?: string;
};

export type UpdateShopPayload = {
  name?: string;
  description?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  barberCount?: number;
};

export async function updateCurrentUser(payload: UpdateProfilePayload) {
  const response = await api.patch<CurrentUserResponse>("/auth/me", payload);
  return response.data;
}

export async function updateMyShop(payload: UpdateShopPayload) {
  const response = await api.patch<ProfileShop>("/shops/me", payload);
  return response.data;
}

export async function uploadProfilePhoto(localUri: string) {
  const formData = new FormData();
  const name = localUri.split("/").pop() || "profile.jpg";
  const type = guessImageMime(name);
  formData.append("photo", {
    uri: localUri,
    name,
    type,
  } as unknown as Blob);

  const response = await api.post<CurrentUserResponse>("/auth/me/photo", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 60_000,
  });
  return response.data;
}

export async function uploadShopPhoto(localUri: string) {
  const formData = new FormData();
  const name = localUri.split("/").pop() || "shop.jpg";
  const type = guessImageMime(name);
  formData.append("photo", {
    uri: localUri,
    name,
    type,
  } as unknown as Blob);

  const response = await api.post<ProfileShop>("/shops/me/photo", formData, {
    headers: { "Content-Type": "multipart/form-data" },
    timeout: 60_000,
  });
  return response.data;
}

function guessImageMime(filename: string) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

function normalizeSessionRole(email: string, role: string): AuthRole {
  if (
    email.trim().toLowerCase() === PLATFORM_ADMIN_EMAIL ||
    role === "ADMIN"
  ) {
    return "ADMIN";
  }
  if (role === "BARBER") return "BARBER";
  return "CUSTOMER";
}

export function sessionUserFromLogin(user: LoginResponse["user"]): SessionUser {
  const email = user.email;
  return {
    id: user.id,
    email,
    role: normalizeSessionRole(email, user.role),
    name: user.name,
    phone: user.phone,
    photoUrl: user.photoUrl ?? null,
  };
}

export function sessionUserFromMe(user: CurrentUserResponse): SessionUser {
  const email = user.email;
  return {
    id: user.userId,
    email,
    role: normalizeSessionRole(email, user.role),
    name: user.name,
    phone: user.phone,
    photoUrl: user.photoUrl,
  };
}
