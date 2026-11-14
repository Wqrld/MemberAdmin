-- Per-association policy for which personal details are asked (REQUIRED / OPTIONAL / HIDDEN_AT_SIGNUP / OFF).
ALTER TABLE "tenants" ADD COLUMN "member_field_policy" JSONB;
