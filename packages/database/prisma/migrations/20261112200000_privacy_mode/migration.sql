-- Privacy mode per association (docs/privacy-mode.md). NULL = off, standard consent wording.
ALTER TABLE "tenants" ADD COLUMN "privacy_mode" JSONB;
