import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { isAxiosError, type InternalAxiosRequestConfig } from "axios";
import { router } from "expo-router";

import { PLATFORM_ADMIN_EMAIL } from "@/constants/platform-admin";
import { api, clearApiAccessToken, setApiAccessToken } from "@/services/api";
import {
  fetchCurrentUser,
  sessionUserFromMe,
  type SessionUser,
} from "@/services/auth-api";
import { unregisterBarberPushNotifications } from "@/services/push-notifications";
import { getStorageItemAsync, setStorageItemAsync, useStorageState } from "@/hooks/use-storage-state";
import { createPersistentSession, refreshPersistentSession, revokePersistentSession } from "@/services/persistent-session";
import { showAppAlert } from "@/utils/app-alert";

const SESSION_STORAGE_KEY = "accessToken";
const USER_STORAGE_KEY = "sessionUser";
const REFRESH_STORAGE_KEY = "refreshToken";

type SessionRequest = InternalAxiosRequestConfig & {
  _sessionRetried?: boolean;
  _sessionGeneration?: number;
};

async function createAndStoreSession(accessToken: string) {
  const persistent = await createPersistentSession(accessToken);
  try {
    await setStorageItemAsync(REFRESH_STORAGE_KEY, persistent.refreshToken, { strict: true });
  } catch (error) {
    try {
      await revokePersistentSession(persistent.refreshToken);
    } catch {
      console.error("Could not revoke an unstored session.");
    }
    throw error;
  }
  return persistent;
}

const SessionContext = createContext<{
  signIn: (accessToken: string, user: SessionUser) => Promise<void>;
  signOut: () => Promise<void>;
  updateUser: (user: SessionUser) => void;
  session?: string | null;
  user: SessionUser | null;
  isLoading: boolean;
} | null>(null);

function parseStoredUser(raw: string | null): SessionUser | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as SessionUser;
    if (
      typeof parsed?.id === "string" &&
      typeof parsed?.email === "string" &&
      (parsed.role === "CUSTOMER" ||
        parsed.role === "BARBER" ||
        parsed.role === "ADMIN")
    ) {
      // Upgrade stale cached customer sessions for the platform admin email.
      if (parsed.email.trim().toLowerCase() === PLATFORM_ADMIN_EMAIL) {
        return { ...parsed, role: "ADMIN" };
      }
      return parsed;
    }
  } catch {
    // Ignore corrupt storage.
  }

  return null;
}

export function useSession() {
  const value = use(SessionContext);
  if (!value) {
    throw new Error("useSession must be wrapped in a <SessionProvider />");
  }

  return value;
}

export function SessionProvider({ children }: PropsWithChildren) {
  const [[isLoadingStorage, session], setSession] = useStorageState(
    SESSION_STORAGE_KEY,
  );
  const [[isLoadingUser, storedUserJson], setStoredUserJson] = useStorageState(
    USER_STORAGE_KEY,
  );
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isValidating, setIsValidating] = useState(true);
  const didValidate = useRef(false);
  const refreshTokenRef = useRef<string | null>(null);
  const refreshInFlight = useRef<Promise<string> | null>(null);
  const generation = useRef(0);
  const storedState = useRef({ session, storedUserJson });

  useEffect(() => {
    storedState.current = { session, storedUserJson };
  }, [session, storedUserJson]);

  useEffect(() => {
    if (isLoadingStorage || isLoadingUser) {
      return;
    }

    async function clearSession() {
      generation.current += 1;
      refreshTokenRef.current = null;
      refreshInFlight.current = null;
      try {
        await setStorageItemAsync(REFRESH_STORAGE_KEY, null, { strict: true });
      } catch {
        console.error("Could not remove the saved session.");
        showAppAlert("Session storage error", "The saved session could not be removed from this device.");
      }
      clearApiAccessToken();
      setUser(null);
      setSession(null);
      setStoredUserJson(null);
    }

    const requestInterceptorId = api.interceptors.request.use((request) => {
      (request as SessionRequest)._sessionGeneration = generation.current;
      return request;
    });
    const interceptorId = api.interceptors.response.use(
      (response) => response,
      async (error: unknown) => {
        if (!isAxiosError(error) || error.response?.status !== 401 || !error.config) {
          return Promise.reject(error);
        }
        const request = error.config as SessionRequest;
        if (request._sessionGeneration !== generation.current) {
          return Promise.reject(error);
        }
        const url = request.url ?? "";
        if (
          url.includes("/auth/login") ||
          url.includes("/auth/google") ||
          url.includes("/auth/register")
        ) {
          return Promise.reject(error);
        }
        if (request._sessionRetried) {
          await clearSession();
          return Promise.reject(error);
        }
        const refreshToken = refreshTokenRef.current;
        if (!refreshToken) {
          await clearSession();
          return Promise.reject(error);
        }
        const startedAt = generation.current;
        try {
          if (!refreshInFlight.current) {
            const pending = refreshPersistentSession(refreshToken);
            refreshInFlight.current = pending;
            void pending.finally(() => {
              if (refreshInFlight.current === pending) refreshInFlight.current = null;
            }).catch(() => undefined);
          }
          const accessToken = await refreshInFlight.current;
          if (startedAt !== generation.current) return Promise.reject(error);
          setApiAccessToken(accessToken);
          setSession(accessToken);
          request._sessionRetried = true;
          request.headers.set("Authorization", `Bearer ${accessToken}`);
          return api.request(request);
        } catch (refreshError) {
          if (
            startedAt === generation.current &&
            isAxiosError(refreshError) &&
            (refreshError.response?.status === 401 || refreshError.response?.status === 400)
          ) {
            await clearSession();
          }
          return Promise.reject(refreshError);
        }
      },
    );

    const ejectInterceptors = () => {
      api.interceptors.request.eject(requestInterceptorId);
      api.interceptors.response.eject(interceptorId);
    };
    if (didValidate.current) {
      return ejectInterceptors;
    }
    didValidate.current = true;

    async function restoreSession() {
      try {
        const { session: storedSession, storedUserJson: storedUser } = storedState.current;
        refreshTokenRef.current = await getStorageItemAsync(REFRESH_STORAGE_KEY);
        if (!storedSession && !refreshTokenRef.current) {
          clearApiAccessToken();
          setUser(null);
          setStoredUserJson(null);
          return;
        }

        const cachedUser = parseStoredUser(storedUser);
        if (cachedUser) setUser(cachedUser);
        if (storedSession) setApiAccessToken(storedSession);
        if (refreshTokenRef.current) {
          const accessToken = await refreshPersistentSession(refreshTokenRef.current);
          setApiAccessToken(accessToken);
          setSession(accessToken);
        }
        const me = await fetchCurrentUser();
        const nextUser = sessionUserFromMe(me);
        setUser(nextUser);
        setStoredUserJson(JSON.stringify(nextUser));
        if (!refreshTokenRef.current && storedSession) {
          const persistent = await createAndStoreSession(storedSession);
          refreshTokenRef.current = persistent.refreshToken;
          setApiAccessToken(persistent.accessToken);
          setSession(persistent.accessToken);
        }
      } catch (error) {
        if (
          isAxiosError(error) &&
          (error.response?.status === 401 ||
            (refreshTokenRef.current && error.response?.status === 400))
        ) {
          await clearSession();
        } else {
          console.error("Could not restore or upgrade the session.");
        }
      } finally {
        setIsValidating(false);
      }
    }

    void restoreSession();
    return ejectInterceptors;
  }, [
    isLoadingStorage,
    isLoadingUser,
    setSession,
    setStoredUserJson,
  ]);

  const signIn = useCallback(
    async (accessToken: string, nextUser: SessionUser) => {
      const persistent = await createAndStoreSession(accessToken);
      generation.current += 1;
      refreshInFlight.current = null;
      refreshTokenRef.current = persistent.refreshToken;
      setApiAccessToken(persistent.accessToken);
      setUser(nextUser);
      setSession(persistent.accessToken);
      setStoredUserJson(JSON.stringify(nextUser));
    },
    [setSession, setStoredUserJson],
  );

  const signOut = useCallback(async () => {
    try {
      await unregisterBarberPushNotifications();
    } catch {
      // Best-effort; still sign out locally.
    }
    const refreshToken = refreshTokenRef.current;
    try {
      await setStorageItemAsync(REFRESH_STORAGE_KEY, null, { strict: true });
    } catch {
      showAppAlert("Could not sign out", "Your saved session could not be removed. Please try again.");
      return;
    }
    generation.current += 1;
    refreshTokenRef.current = null;
    refreshInFlight.current = null;
    if (refreshToken) {
      try {
        await revokePersistentSession(refreshToken);
      } catch {
        console.error("Could not revoke the session.");
        showAppAlert("Sign-out warning", "This device was signed out, but the server could not revoke the session. Please contact support.");
      }
    }
    clearApiAccessToken();
    setUser(null);
    setSession(null);
    setStoredUserJson(null);
    // Leave admin/customer stacks — otherwise Expo keeps the old URL (e.g. /admin).
    try {
      router.replace("/auth");
    } catch {
      // Router may not be ready during early boot; storage clear is enough.
    }
  }, [setSession, setStoredUserJson]);

  const updateUser = useCallback(
    (nextUser: SessionUser) => {
      setUser(nextUser);
      setStoredUserJson(JSON.stringify(nextUser));
    },
    [setStoredUserJson],
  );

  const value = useMemo(
    () => ({
      session,
      user,
      isLoading: isLoadingStorage || isLoadingUser || isValidating,
      signIn,
      signOut,
      updateUser,
    }),
    [
      isLoadingStorage,
      isLoadingUser,
      isValidating,
      session,
      signIn,
      signOut,
      updateUser,
      user,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}
