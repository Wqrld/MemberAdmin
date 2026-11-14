-- Who was deactivated for unpaid dues, and who is exempt. members already has RLS.
ALTER TABLE "members"
  ADD COLUMN "unpaid_expired_at" TIMESTAMPTZ(3),
  ADD COLUMN "expiry_exempt" BOOLEAN NOT NULL DEFAULT false;
