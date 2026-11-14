-- Per-form counter of sign-up submissions dropped by the spam protection.
ALTER TABLE "signup_forms" ADD COLUMN "blocked_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "signup_forms" ADD COLUMN "last_blocked_at" TIMESTAMPTZ(3);
