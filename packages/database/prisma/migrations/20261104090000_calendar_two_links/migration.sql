-- Calendar feeds become two fixed links per member (mine / all). Existing tokens
-- are stored hashed only, so they cannot be shown again: drop them and let each
-- member's page issue fresh links.
DELETE FROM "calendar_subscriptions";

DROP INDEX IF EXISTS "calendar_subscriptions_tenant_id_member_id_idx";
ALTER TABLE "calendar_subscriptions"
  DROP COLUMN "label",
  DROP COLUMN "revoked_at",
  ADD COLUMN "token_encrypted" BYTEA NOT NULL;

CREATE UNIQUE INDEX "calendar_subscriptions_tenant_id_member_id_include_all_key"
  ON "calendar_subscriptions"("tenant_id", "member_id", "include_all");
