-- CreateEnum
CREATE TYPE "TabMode" AS ENUM ('OFF', 'MONTHLY', 'QUARTERLY', 'MANUAL');

-- AlterEnum
ALTER TYPE "ChargeSource" ADD VALUE 'TAB';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ChargeStatus" ADD VALUE 'ON_TAB';
ALTER TYPE "ChargeStatus" ADD VALUE 'INVOICED';

-- AlterTable
ALTER TABLE "billing_settings" ADD COLUMN     "tab_billing_day" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "tab_minimum_cents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "tab_mode" "TabMode" NOT NULL DEFAULT 'OFF';

-- AlterTable
ALTER TABLE "charges" ADD COLUMN     "rolled_up_into_id" UUID;

-- CreateIndex
CREATE INDEX "charges_tenant_id_rolled_up_into_id_idx" ON "charges"("tenant_id", "rolled_up_into_id");

-- AddForeignKey
ALTER TABLE "charges" ADD CONSTRAINT "charges_tenant_id_rolled_up_into_id_fkey" FOREIGN KEY ("tenant_id", "rolled_up_into_id") REFERENCES "charges"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

