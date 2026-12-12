-- Money ledger fixes: stable journal history, credit notes, refunds that release allocations,
-- income ledger codes, bank lines in the journal, and removal of the unused Mollie mandate model.

-- DropForeignKey
ALTER TABLE "payment_mandates" DROP CONSTRAINT "payment_mandates_tenant_id_member_id_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_tenant_id_mandate_id_fkey";

-- AlterTable
ALTER TABLE "bank_lines" ADD COLUMN     "in_journal" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "billing_settings" ADD COLUMN     "ledger_codes" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "credited_cents" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "memberships" DROP COLUMN "provider_subscription_id";

-- AlterTable
ALTER TABLE "payments" DROP COLUMN "mandate_id",
ADD COLUMN     "bank_line_id" UUID,
ADD COLUMN     "reversed_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "payout_items" ADD COLUMN     "paid_at" TIMESTAMPTZ(3),
ADD COLUMN     "returned_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "released_allocations" JSONB NOT NULL DEFAULT '[]';

-- DropTable
DROP TABLE "payment_mandates";

-- DropEnum
DROP TYPE "MandateStatus";

-- CreateTable
CREATE TABLE "credit_notes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "number" VARCHAR(40) NOT NULL,
    "year" INTEGER NOT NULL,
    "sequence" INTEGER NOT NULL,
    "issue_date" DATE NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "reason" VARCHAR(300),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "credit_notes_tenant_id_invoice_id_idx" ON "credit_notes"("tenant_id", "invoice_id");

-- CreateIndex
CREATE INDEX "credit_notes_tenant_id_issue_date_idx" ON "credit_notes"("tenant_id", "issue_date");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_tenant_id_id_key" ON "credit_notes"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_tenant_id_number_key" ON "credit_notes"("tenant_id", "number");

-- CreateIndex
CREATE INDEX "payments_tenant_id_bank_line_id_idx" ON "payments"("tenant_id", "bank_line_id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_reversed_at_idx" ON "payments"("tenant_id", "reversed_at");

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoices"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;


-- Backfill ------------------------------------------------------------------------------------

-- Chargebacks before this migration: the reversal date is the last update.
UPDATE "payments" SET "reversed_at" = "updated_at" WHERE "status" = 'CHARGED_BACK' AND "reversed_at" IS NULL;

-- Payments matched from a bank line (only the first payment of a line was linked before).
UPDATE "payments" p SET "bank_line_id" = bl."id"
  FROM "bank_lines" bl
 WHERE bl."payment_id" = p."id" AND bl."tenant_id" = p."tenant_id" AND p."bank_line_id" IS NULL;

-- Confirmed payout transfers keep their payment date.
UPDATE "payout_items" pi SET "paid_at" = c."paid_at"
  FROM "expense_claims" c
 WHERE pi."claim_id" = c."id" AND pi."tenant_id" = c."tenant_id" AND pi."status" = 'PAID' AND c."paid_at" IS NOT NULL;

-- Fully credited invoices get a credit note with its own number, in order of crediting.
WITH credited AS (
  SELECT i."id", i."tenant_id", i."total_cents", i."currency", i."void_reason", i."voided_at",
         (i."voided_at" AT TIME ZONE t."timezone")::date AS issue_date,
         EXTRACT(YEAR FROM (i."voided_at" AT TIME ZONE t."timezone"))::int AS year
    FROM "invoices" i
    JOIN "tenants" t ON t."id" = i."tenant_id"
   WHERE i."status" = 'CREDITED' AND i."voided_at" IS NOT NULL
),
numbered AS (
  SELECT c.*, ROW_NUMBER() OVER (PARTITION BY c."tenant_id", c.year ORDER BY c."voided_at", c."id") AS seq
    FROM credited c
)
INSERT INTO "credit_notes" ("id", "tenant_id", "invoice_id", "number", "year", "sequence", "issue_date",
                            "amount_cents", "currency", "reason", "created_at")
SELECT gen_random_uuid(), n."tenant_id", n."id", 'C' || n.year || '-' || LPAD(n.seq::text, 4, '0'), n.year, n.seq,
       n.issue_date, n."total_cents", n."currency", n."void_reason", n."voided_at"
  FROM numbered n;

INSERT INTO "billing_counters" ("id", "tenant_id", "key", "value")
SELECT gen_random_uuid(), "tenant_id", 'credit:' || "year", MAX("sequence")
  FROM "credit_notes"
 GROUP BY "tenant_id", "year"
ON CONFLICT ("tenant_id", "key") DO UPDATE SET "value" = GREATEST("billing_counters"."value", EXCLUDED."value");

UPDATE "invoices" SET "credited_cents" = "total_cents" WHERE "status" = 'CREDITED';

-- The charge of a credited invoice owes nothing any more. It was marked REFUNDED when money had
-- come in, though nothing went back; the money still received is now visible as overpaid.
UPDATE "charges" ch SET "amount_cents" = 0, "status" = 'VOID'
  FROM "invoices" i
 WHERE ch."invoice_id" = i."id" AND ch."tenant_id" = i."tenant_id" AND i."status" = 'CREDITED';
