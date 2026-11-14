-- Custom domains: ownership proof bookkeeping, and "verified" (not "claimed") reserves a hostname.
-- tenant_domains already has tenant_id, so the generic RLS script covers it.
ALTER TABLE "tenant_domains"
  ADD COLUMN "last_checked_at" TIMESTAMPTZ(3),
  ADD COLUMN "failure_reason" VARCHAR(64);

DROP INDEX "tenant_domains_hostname_key";
CREATE INDEX "tenant_domains_hostname_idx" ON "tenant_domains"("hostname");
CREATE UNIQUE INDEX "tenant_domains_tenant_id_hostname_key" ON "tenant_domains"("tenant_id", "hostname");

-- One owner per hostname, however many associations are still waiting on DNS.
CREATE UNIQUE INDEX "tenant_domains_one_verified_per_hostname"
  ON "tenant_domains"("hostname") WHERE "verification_status" = 'VERIFIED';

-- Exactly one primary address per association (links in emails, pay links).
CREATE UNIQUE INDEX "tenant_domains_one_primary_per_tenant"
  ON "tenant_domains"("tenant_id") WHERE "is_primary";
