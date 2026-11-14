-- CreateEnum
CREATE TYPE "DuesPeriod" AS ENUM ('YEARLY', 'SEMESTER', 'QUARTERLY', 'MONTHLY', 'ONE_TIME');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('OPEN', 'PARTIALLY_PAID', 'PAID', 'VOID', 'CREDITED');

-- CreateEnum
CREATE TYPE "BillingRunStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "SepaMandateStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "SepaSequence" AS ENUM ('FRST', 'RCUR');

-- CreateEnum
CREATE TYPE "MandateSignedVia" AS ENUM ('APP', 'PAPER', 'IMPORT');

-- CreateEnum
CREATE TYPE "CollectionBatchStatus" AS ENUM ('CREATED', 'SUBMITTED', 'PROCESSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CollectionItemStatus" AS ENUM ('PENDING', 'COLLECTED', 'REVERSED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BankLineStatus" AS ENUM ('MATCHED', 'UNMATCHED', 'IGNORED');

-- CreateEnum
CREATE TYPE "BankLineDirection" AS ENUM ('CREDIT', 'DEBIT');

-- AlterEnum
ALTER TYPE "PaymentProvider" ADD VALUE 'SEPA_DIRECT_DEBIT';

-- AlterTable
ALTER TABLE "charges" ADD COLUMN     "invoice_id" UUID;

-- CreateTable
CREATE TABLE "billing_settings" (
    "tenant_id" UUID NOT NULL,
    "creditor_id" VARCHAR(35),
    "creditor_name" VARCHAR(70),
    "creditor_iban_encrypted" BYTEA,
    "creditor_bic" VARCHAR(11),
    "address_line1" VARCHAR(200),
    "address_line2" VARCHAR(200),
    "postal_code" VARCHAR(16),
    "city" VARCHAR(120),
    "country" CHAR(2),
    "kvk_number" VARCHAR(20),
    "payment_term_days" INTEGER NOT NULL DEFAULT 14,
    "invoice_footer" VARCHAR(1000),
    "collection_lead_days" INTEGER NOT NULL DEFAULT 2,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "billing_settings_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "billing_counters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "billing_counters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dues_rules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "tier_id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "period" "DuesPeriod" NOT NULL DEFAULT 'YEARLY',
    "age_discounts" JSONB NOT NULL DEFAULT '[]',
    "age_reference_date" VARCHAR(5),
    "pro_rata" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "dues_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "period_key" VARCHAR(16) NOT NULL,
    "status" "BillingRunStatus" NOT NULL DEFAULT 'PENDING',
    "params" JSONB NOT NULL DEFAULT '{}',
    "candidates" INTEGER NOT NULL DEFAULT 0,
    "invoiced_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "total_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "skipped" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "billing_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "number" VARCHAR(40) NOT NULL,
    "year" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'OPEN',
    "issue_date" DATE NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "total_cents" INTEGER NOT NULL,
    "paid_cents" INTEGER NOT NULL DEFAULT 0,
    "description" VARCHAR(300),
    "bill_to" JSONB NOT NULL DEFAULT '{}',
    "billing_run_id" UUID,
    "tier_id" UUID,
    "period_key" VARCHAR(16),
    "dedupe_key" VARCHAR(80),
    "pay_token" VARCHAR(64) NOT NULL,
    "sent_at" TIMESTAMPTZ(3),
    "paid_at" TIMESTAMPTZ(3),
    "voided_at" TIMESTAMPTZ(3),
    "void_reason" VARCHAR(300),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_cents" INTEGER NOT NULL,
    "amount_cents" INTEGER NOT NULL,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sepa_mandates" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "reference" VARCHAR(35) NOT NULL,
    "iban_encrypted" BYTEA NOT NULL,
    "iban_hash" VARCHAR(64) NOT NULL,
    "bic" VARCHAR(11),
    "account_holder" VARCHAR(200) NOT NULL,
    "signed_at" DATE NOT NULL,
    "signed_via" "MandateSignedVia" NOT NULL,
    "sequence" "SepaSequence" NOT NULL DEFAULT 'FRST',
    "status" "SepaMandateStatus" NOT NULL DEFAULT 'ACTIVE',
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_reason" VARCHAR(300),
    "consent_text" TEXT,
    "creditor_id" VARCHAR(35),
    "consent_ip" VARCHAR(64),
    "last_collected_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sepa_mandates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "message_id" VARCHAR(35) NOT NULL,
    "status" "CollectionBatchStatus" NOT NULL DEFAULT 'CREATED',
    "requested_collection_date" DATE NOT NULL,
    "item_count" INTEGER NOT NULL DEFAULT 0,
    "total_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "creditor" JSONB NOT NULL DEFAULT '{}',
    "created_by_id" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "mandate_id" UUID NOT NULL,
    "sequence" "SepaSequence" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "end_to_end_id" VARCHAR(35) NOT NULL,
    "remittance" VARCHAR(140) NOT NULL,
    "status" "CollectionItemStatus" NOT NULL DEFAULT 'PENDING',
    "payment_id" UUID,
    "return_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statements" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "file_hash" VARCHAR(64) NOT NULL,
    "account_iban" VARCHAR(34),
    "statement_ref" VARCHAR(100),
    "from_date" DATE,
    "to_date" DATE,
    "line_count" INTEGER NOT NULL DEFAULT 0,
    "new_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "matched_count" INTEGER NOT NULL DEFAULT 0,
    "unmatched_count" INTEGER NOT NULL DEFAULT 0,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "unique_key" VARCHAR(64) NOT NULL,
    "direction" "BankLineDirection" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "booking_date" DATE,
    "value_date" DATE,
    "counterparty_name" VARCHAR(200),
    "counterparty_iban_encrypted" BYTEA,
    "counterparty_iban_hash" VARCHAR(64),
    "end_to_end_id" VARCHAR(100),
    "batch_ref" VARCHAR(100),
    "remittance" VARCHAR(500),
    "is_return" BOOLEAN NOT NULL DEFAULT false,
    "return_reason" VARCHAR(300),
    "status" "BankLineStatus" NOT NULL DEFAULT 'UNMATCHED',
    "match_method" VARCHAR(20),
    "matched_invoice_id" UUID,
    "payment_id" UUID,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "bank_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_counters_tenant_id_key_key" ON "billing_counters"("tenant_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "dues_rules_tenant_id_id_key" ON "dues_rules"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "dues_rules_tenant_id_tier_id_key" ON "dues_rules"("tenant_id", "tier_id");

-- CreateIndex
CREATE INDEX "billing_runs_tenant_id_created_at_idx" ON "billing_runs"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_runs_tenant_id_id_key" ON "billing_runs"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_pay_token_key" ON "invoices"("pay_token");

-- CreateIndex
CREATE INDEX "invoices_tenant_id_status_due_at_idx" ON "invoices"("tenant_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "invoices_tenant_id_member_id_idx" ON "invoices"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "invoices_tenant_id_billing_run_id_idx" ON "invoices"("tenant_id", "billing_run_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_id_key" ON "invoices"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_number_key" ON "invoices"("tenant_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenant_id_member_id_dedupe_key_key" ON "invoices"("tenant_id", "member_id", "dedupe_key");

-- CreateIndex
CREATE INDEX "invoice_lines_tenant_id_invoice_id_idx" ON "invoice_lines"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "sepa_mandates_tenant_id_member_id_status_idx" ON "sepa_mandates"("tenant_id", "member_id", "status");

-- CreateIndex
CREATE INDEX "sepa_mandates_tenant_id_iban_hash_idx" ON "sepa_mandates"("tenant_id", "iban_hash");

-- CreateIndex
CREATE UNIQUE INDEX "sepa_mandates_tenant_id_id_key" ON "sepa_mandates"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sepa_mandates_tenant_id_reference_key" ON "sepa_mandates"("tenant_id", "reference");

-- CreateIndex
CREATE INDEX "collection_batches_tenant_id_status_idx" ON "collection_batches"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "collection_batches_tenant_id_id_key" ON "collection_batches"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_batches_tenant_id_message_id_key" ON "collection_batches"("tenant_id", "message_id");

-- CreateIndex
CREATE INDEX "collection_items_tenant_id_end_to_end_id_idx" ON "collection_items"("tenant_id", "end_to_end_id");

-- CreateIndex
CREATE INDEX "collection_items_tenant_id_invoice_id_idx" ON "collection_items"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "collection_items_tenant_id_batch_id_idx" ON "collection_items"("tenant_id", "batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_items_tenant_id_id_key" ON "collection_items"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_items_tenant_id_end_to_end_id_batch_id_key" ON "collection_items"("tenant_id", "end_to_end_id", "batch_id");

-- CreateIndex
CREATE INDEX "bank_statements_tenant_id_created_at_idx" ON "bank_statements"("tenant_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statements_tenant_id_id_key" ON "bank_statements"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "bank_lines_tenant_id_status_idx" ON "bank_lines"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "bank_lines_tenant_id_statement_id_idx" ON "bank_lines"("tenant_id", "statement_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_lines_tenant_id_id_key" ON "bank_lines"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_lines_tenant_id_unique_key_key" ON "bank_lines"("tenant_id", "unique_key");

-- CreateIndex
CREATE UNIQUE INDEX "charges_tenant_id_invoice_id_key" ON "charges"("tenant_id", "invoice_id");

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "billing_settings" ADD CONSTRAINT "billing_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_counters" ADD CONSTRAINT "billing_counters_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dues_rules" ADD CONSTRAINT "dues_rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dues_rules" ADD CONSTRAINT "dues_rules_tenant_id_tier_id_fkey" FOREIGN KEY ("tenant_id", "tier_id") REFERENCES "membership_tiers"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "billing_runs" ADD CONSTRAINT "billing_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenant_id_billing_run_id_fkey" FOREIGN KEY ("tenant_id", "billing_run_id") REFERENCES "billing_runs"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "sepa_mandates" ADD CONSTRAINT "sepa_mandates_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sepa_mandates" ADD CONSTRAINT "sepa_mandates_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "collection_batches" ADD CONSTRAINT "collection_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_tenant_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "collection_batches"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_tenant_id_mandate_id_fkey" FOREIGN KEY ("tenant_id", "mandate_id") REFERENCES "sepa_mandates"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_lines" ADD CONSTRAINT "bank_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_lines" ADD CONSTRAINT "bank_lines_tenant_id_statement_id_fkey" FOREIGN KEY ("tenant_id", "statement_id") REFERENCES "bank_statements"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "bank_lines" ADD CONSTRAINT "bank_lines_tenant_id_matched_invoice_id_fkey" FOREIGN KEY ("tenant_id", "matched_invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- At most one active own-bank mandate per member (Prisma cannot express partial indexes).
CREATE UNIQUE INDEX "sepa_mandates_one_active_per_member" ON "sepa_mandates" ("tenant_id", "member_id") WHERE "status" = 'ACTIVE';
