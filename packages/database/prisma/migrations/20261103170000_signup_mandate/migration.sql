-- AlterTable
ALTER TABLE "membership_applications" ADD COLUMN     "mandate_account_holder" VARCHAR(200),
ADD COLUMN     "mandate_consent_ip" VARCHAR(64),
ADD COLUMN     "mandate_consent_text" TEXT,
ADD COLUMN     "mandate_creditor_id" VARCHAR(35),
ADD COLUMN     "mandate_iban_encrypted" BYTEA,
ADD COLUMN     "mandate_iban_hash" VARCHAR(64),
ADD COLUMN     "mandate_signed_at" TIMESTAMPTZ(3),
ADD COLUMN     "payment_requested" BOOLEAN NOT NULL DEFAULT false;

