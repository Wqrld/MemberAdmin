-- CreateEnum
CREATE TYPE "SuppressionReason" AS ENUM ('UNSUBSCRIBED', 'BOUNCED', 'COMPLAINED', 'MANUAL');

-- CreateEnum
CREATE TYPE "HandoverMode" AS ENUM ('IMMEDIATE', 'ON_ACCEPTANCE', 'AT_DATE');

-- CreateEnum
CREATE TYPE "HandoverStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'DPA';

-- AlterTable
ALTER TABLE "activity_series" ADD COLUMN     "audiences" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "cancellation_minutes_before" INTEGER,
ADD COLUMN     "category" VARCHAR(60),
ADD COLUMN     "collect_availability" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "initial_status" "ActivityStatus" NOT NULL DEFAULT 'PUBLISHED',
ADD COLUMN     "requires_payment" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "signup_closes_minutes_before" INTEGER,
ADD COLUMN     "signup_opens_minutes_before" INTEGER;

-- CreateTable
CREATE TABLE "email_suppressions" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "reason" "SuppressionReason" NOT NULL,
    "source" VARCHAR(100),
    "detail" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_template_overrides" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "locale" VARCHAR(5) NOT NULL,
    "subject" VARCHAR(300) NOT NULL,
    "heading" VARCHAR(300),
    "body_html" TEXT NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_template_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "handovers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "mode" "HandoverMode" NOT NULL,
    "effective_at" TIMESTAMPTZ(3),
    "outgoing_member_ids" UUID[],
    "outgoing_role_ids" UUID[],
    "status" "HandoverStatus" NOT NULL DEFAULT 'PENDING',
    "note" VARCHAR(500),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "handovers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invites" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "first_name" VARCHAR(100),
    "last_name" VARCHAR(100),
    "role_ids" UUID[],
    "token_hash" VARCHAR(64) NOT NULL,
    "invited_by_id" UUID,
    "handover_id" UUID,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "accepted_member_id" UUID,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dpa_signatures" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "version" VARCHAR(20) NOT NULL,
    "locale" VARCHAR(5) NOT NULL,
    "text_hash" VARCHAR(64) NOT NULL,
    "signer_name" VARCHAR(200) NOT NULL,
    "signer_title" VARCHAR(200),
    "signer_member_id" UUID,
    "ip_address" VARCHAR(45),
    "user_agent" VARCHAR(512),
    "signed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pdf_file_id" UUID,

    CONSTRAINT "dpa_signatures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_suppressions_tenant_id_email_key" ON "email_suppressions"("tenant_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "email_template_overrides_tenant_id_key_locale_key" ON "email_template_overrides"("tenant_id", "key", "locale");

-- CreateIndex
CREATE INDEX "handovers_tenant_id_status_idx" ON "handovers"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "invites_token_hash_key" ON "invites"("token_hash");

-- CreateIndex
CREATE INDEX "invites_tenant_id_email_idx" ON "invites"("tenant_id", "email");

-- CreateIndex
CREATE INDEX "invites_tenant_id_handover_id_idx" ON "invites"("tenant_id", "handover_id");

-- CreateIndex
CREATE UNIQUE INDEX "dpa_signatures_tenant_id_version_key" ON "dpa_signatures"("tenant_id", "version");

-- CreateIndex
CREATE INDEX "email_messages_provider_message_id_idx" ON "email_messages"("provider_message_id");

-- AddForeignKey
ALTER TABLE "email_suppressions" ADD CONSTRAINT "email_suppressions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_template_overrides" ADD CONSTRAINT "email_template_overrides_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "handovers" ADD CONSTRAINT "handovers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_handover_id_fkey" FOREIGN KEY ("handover_id") REFERENCES "handovers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dpa_signatures" ADD CONSTRAINT "dpa_signatures_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

