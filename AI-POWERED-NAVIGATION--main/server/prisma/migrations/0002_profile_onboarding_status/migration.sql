-- Safe additive migration for storing onboarding completion status on UserPreference
ALTER TABLE "UserPreference"
  ADD COLUMN IF NOT EXISTS "onboardingCompleted" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "UserPreference"
  ADD COLUMN IF NOT EXISTS "onboardingStatus" TEXT NOT NULL DEFAULT 'PENDING';
