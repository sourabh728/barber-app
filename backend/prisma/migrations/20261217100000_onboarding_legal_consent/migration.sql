ALTER TABLE "User" ADD COLUMN "requiresTermsConsent" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ALTER COLUMN "requiresTermsConsent" SET DEFAULT true;

CREATE TABLE "LegalConsent" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "version" TEXT NOT NULL,
  "termsSnapshot" JSONB NOT NULL,
  "privacyUrl" TEXT NOT NULL,
  "acceptedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LegalConsent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LegalConsent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "LegalConsent_userId_role_version_key" ON "LegalConsent"("userId", "role", "version");
