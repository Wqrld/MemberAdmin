-- Expense claims (declaraties) and pain.001 payouts (docs/expense-claims.md).
-- RLS policies for the new tables are added by scripts/apply-rls.ts.

-- CreateEnum
CREATE TYPE "ExpenseClaimStatus" AS ENUM ('SUBMITTED', 'RETURNED', 'APPROVED', 'REJECTED', 'WITHDRAWN', 'PAYING', 'PAID');

-- CreateEnum
CREATE TYPE "ExpensePayoutMethod" AS ENUM ('BATCH', 'MANUAL');

-- CreateEnum
CREATE TYPE "PayoutBatchStatus" AS ENUM ('CREATED', 'SUBMITTED', 'PROCESSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayoutItemStatus" AS ENUM ('PENDING', 'PAID', 'RETURNED');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'RECEIPT';

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "ledger_code" VARCHAR(20),
    "position" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_claims" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "number" VARCHAR(40) NOT NULL,
    "year" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "member_id" UUID NOT NULL,
    "status" "ExpenseClaimStatus" NOT NULL DEFAULT 'SUBMITTED',
    "description" VARCHAR(300) NOT NULL,
    "committee_id" UUID,
    "activity_id" UUID,
    "total_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "payout_iban_encrypted" BYTEA NOT NULL,
    "payout_iban_hash" VARCHAR(64) NOT NULL,
    "payout_account_holder" VARCHAR(200) NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decision_reason" VARCHAR(500),
    "paid_at" TIMESTAMPTZ(3),
    "paid_via" "ExpensePayoutMethod",
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expense_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_claim_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "spent_on" DATE NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "category_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "receipt_file_id" UUID NOT NULL,

    CONSTRAINT "expense_claim_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_batches" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "message_id" VARCHAR(35) NOT NULL,
    "status" "PayoutBatchStatus" NOT NULL DEFAULT 'CREATED',
    "requested_execution_date" DATE NOT NULL,
    "item_count" INTEGER NOT NULL DEFAULT 0,
    "total_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "debtor" JSONB NOT NULL DEFAULT '{}',
    "created_by_id" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "processed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_items" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "end_to_end_id" VARCHAR(35) NOT NULL,
    "creditor_name" VARCHAR(200) NOT NULL,
    "creditor_iban_encrypted" BYTEA NOT NULL,
    "remittance" VARCHAR(140) NOT NULL,
    "status" "PayoutItemStatus" NOT NULL DEFAULT 'PENDING',
    "return_reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "expense_categories_tenant_id_position_idx" ON "expense_categories"("tenant_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_tenant_id_id_key" ON "expense_categories"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "expense_claims_tenant_id_status_idx" ON "expense_claims"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "expense_claims_tenant_id_member_id_idx" ON "expense_claims"("tenant_id", "member_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_claims_tenant_id_id_key" ON "expense_claims"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_claims_tenant_id_number_key" ON "expense_claims"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "expense_claim_lines_tenant_id_claim_id_idx" ON "expense_claim_lines"("tenant_id", "claim_id");

-- CreateIndex
CREATE INDEX "expense_claim_lines_tenant_id_category_id_idx" ON "expense_claim_lines"("tenant_id", "category_id");

-- CreateIndex
CREATE INDEX "payout_batches_tenant_id_status_idx" ON "payout_batches"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "payout_batches_tenant_id_id_key" ON "payout_batches"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_batches_tenant_id_message_id_key" ON "payout_batches"("tenant_id", "message_id");

-- CreateIndex
CREATE INDEX "payout_items_tenant_id_batch_id_idx" ON "payout_items"("tenant_id", "batch_id");

-- CreateIndex
CREATE INDEX "payout_items_tenant_id_claim_id_idx" ON "payout_items"("tenant_id", "claim_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_items_tenant_id_id_key" ON "payout_items"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_items_tenant_id_end_to_end_id_key" ON "payout_items"("tenant_id", "end_to_end_id");

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_tenant_id_committee_id_fkey" FOREIGN KEY ("tenant_id", "committee_id") REFERENCES "committees"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_tenant_id_activity_id_fkey" FOREIGN KEY ("tenant_id", "activity_id") REFERENCES "activities"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "expense_claim_lines" ADD CONSTRAINT "expense_claim_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_claim_lines" ADD CONSTRAINT "expense_claim_lines_tenant_id_claim_id_fkey" FOREIGN KEY ("tenant_id", "claim_id") REFERENCES "expense_claims"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "expense_claim_lines" ADD CONSTRAINT "expense_claim_lines_tenant_id_category_id_fkey" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "expense_categories"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "expense_claim_lines" ADD CONSTRAINT "expense_claim_lines_tenant_id_receipt_file_id_fkey" FOREIGN KEY ("tenant_id", "receipt_file_id") REFERENCES "files"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_tenant_id_batch_id_fkey" FOREIGN KEY ("tenant_id", "batch_id") REFERENCES "payout_batches"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_tenant_id_claim_id_fkey" FOREIGN KEY ("tenant_id", "claim_id") REFERENCES "expense_claims"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;


-- Invariants Prisma cannot express.
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_amounts_check" CHECK ("total_cents" > 0);
ALTER TABLE "expense_claim_lines" ADD CONSTRAINT "expense_claim_lines_amounts_check" CHECK ("amount_cents" > 0);
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_amounts_check" CHECK ("item_count" >= 0 AND "total_cents" >= 0);
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_amounts_check" CHECK ("amount_cents" > 0);

-- Existing associations: give the seeded system roles the new expense permissions,
-- matching SYSTEM_ROLES in packages/contracts/src/permissions.ts. Custom roles are
-- left alone; boards grant those themselves.
UPDATE "roles" SET "permissions" = array_cat("permissions", ARRAY['expenses:submit', 'expenses:manage'])
  WHERE "is_system" AND "key" IN ('board', 'treasurer')
    AND NOT ('expenses:manage' = ANY("permissions"));
UPDATE "roles" SET "permissions" = array_append("permissions", 'expenses:submit')
  WHERE "is_system" AND "key" = 'member'
    AND NOT ('expenses:submit' = ANY("permissions"));
