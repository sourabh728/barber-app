import { api } from "@/services/api";

type LegalDocument = {
  role: "CUSTOMER" | "BARBER";
  version: string;
  privacyUrl: string;
  terms: { title: string; body: string }[];
};

export type LegalConsentStatus =
  | { required: false }
  | { required: true; document: LegalDocument };

export async function fetchLegalConsent() {
  return (await api.get<LegalConsentStatus>("/auth/me/legal-consent")).data;
}

export async function acceptLegalConsent(version: string) {
  await api.post("/auth/me/legal-consent", { version });
}
