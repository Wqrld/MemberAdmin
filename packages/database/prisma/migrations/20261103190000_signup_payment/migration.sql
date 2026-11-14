-- AlterTable
ALTER TABLE "membership_applications" ADD COLUMN     "pay_token" VARCHAR(64);

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "application_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "membership_applications_pay_token_key" ON "membership_applications"("pay_token");

-- CreateIndex
CREATE INDEX "payments_tenant_id_application_id_idx" ON "payments"("tenant_id", "application_id");

