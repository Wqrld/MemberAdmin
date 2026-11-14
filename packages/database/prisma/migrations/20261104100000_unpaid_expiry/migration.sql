-- Opt-in expiry of members whose dues stay unpaid. billing_settings already has RLS.
ALTER TABLE "billing_settings"
  ADD COLUMN "expire_unpaid_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "expire_unpaid_grace_days" INTEGER NOT NULL DEFAULT 30;
