-- Adds SignInThrottle: unsuccessful sign-ins per email address, whatever IP
-- addresses they come from. Only adds a table; nothing else changes.

-- One transaction: if any statement fails, nothing is changed.
BEGIN;

CREATE TABLE "SignInThrottle" (
    "key" TEXT NOT NULL,
    "failures" INTEGER NOT NULL,
    "lastAttemptAt" TIMESTAMP(3) NOT NULL,
    "lockedUntil" TIMESTAMP(3),

    CONSTRAINT "SignInThrottle_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "SignInThrottle_lastAttemptAt_idx" ON "SignInThrottle"("lastAttemptAt");

ALTER TABLE "SignInThrottle" ADD CONSTRAINT "SignInThrottle_failures_check" CHECK ("failures" >= 0);

COMMIT;
