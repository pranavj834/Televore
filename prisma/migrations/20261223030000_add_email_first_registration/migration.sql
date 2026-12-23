-- Adds email-first registration: PendingRegistration (people who haven't
-- finished signing up) and RegistrationEmail (the emails sent to them). Only
-- adds these two tables; nothing else changes, and neither refers to User.

-- One transaction: if any statement fails, nothing is changed.
BEGIN;

CREATE TABLE "PendingRegistration" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PendingRegistration_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "RegistrationEmail" (
    "id" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "tokenHash" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "registrationId" TEXT,

    CONSTRAINT "RegistrationEmail_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PendingRegistration_email_key" ON "PendingRegistration"("email");
CREATE INDEX "PendingRegistration_expiresAt_idx" ON "PendingRegistration"("expiresAt");
CREATE UNIQUE INDEX "RegistrationEmail_tokenHash_key" ON "RegistrationEmail"("tokenHash");
CREATE INDEX "RegistrationEmail_recipient_sentAt_idx" ON "RegistrationEmail"("recipient", "sentAt");
CREATE INDEX "RegistrationEmail_sentAt_idx" ON "RegistrationEmail"("sentAt");
CREATE INDEX "RegistrationEmail_registrationId_idx" ON "RegistrationEmail"("registrationId");

ALTER TABLE "RegistrationEmail" ADD CONSTRAINT "RegistrationEmail_registrationId_fkey"
  FOREIGN KEY ("registrationId") REFERENCES "PendingRegistration"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- As for User: one spelling per address, so "unique" really means one each.
ALTER TABLE "PendingRegistration" ADD CONSTRAINT "PendingRegistration_email_lowercase" CHECK ("email" = lower("email"));

COMMIT;
