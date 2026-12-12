-- Production mode (docs/production-mode.md): per-association beta opt-in, set by the operator CLI.
ALTER TABLE "tenants" ADD COLUMN "beta_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
