import { create } from "axios";
import { apiBaseUrl } from "./api";

const sessionClient = create({ baseURL: apiBaseUrl, timeout: 60_000 });

export async function createPersistentSession(accessToken: string) {
  const response = await sessionClient.post<{ accessToken: string; refreshToken: string }>(
    "/auth/session",
    undefined,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  return response.data;
}

export async function refreshPersistentSession(refreshToken: string) {
  const response = await sessionClient.post<{ accessToken: string }>(
    "/auth/session/refresh",
    { refreshToken },
  );
  return response.data.accessToken;
}

export async function revokePersistentSession(refreshToken: string) {
  await sessionClient.post("/auth/session/logout", { refreshToken });
}
