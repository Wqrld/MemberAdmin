-- Per-association switch for password sign-in. Magic links always work; off keeps stored passwords.
ALTER TABLE "tenants" ADD COLUMN "password_login_enabled" BOOLEAN NOT NULL DEFAULT true;
