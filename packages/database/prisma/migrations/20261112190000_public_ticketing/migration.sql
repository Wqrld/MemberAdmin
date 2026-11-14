-- Public ticketing for non-members (docs/public-ticketing.md).
-- RLS policies for ticket_types and ticket_orders are added by scripts/apply-rls.ts.

-- CreateEnum
CREATE TYPE "TicketOrderStatus" AS ENUM ('PENDING', 'PAID', 'EXPIRED', 'CANCELLED');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "ticket_order_id" UUID;

-- CreateTable
CREATE TABLE "ticket_types" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(300),
    "price_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "quota" INTEGER,
    "taken_count" INTEGER NOT NULL DEFAULT 0,
    "members_only" BOOLEAN NOT NULL DEFAULT false,
    "max_per_order" INTEGER NOT NULL DEFAULT 10,
    "sales_start_at" TIMESTAMPTZ(3),
    "sales_end_at" TIMESTAMPTZ(3),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_orders" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "ticket_type_id" UUID NOT NULL,
    "member_id" UUID,
    "status" "TicketOrderStatus" NOT NULL DEFAULT 'PENDING',
    "quantity" INTEGER NOT NULL,
    "unit_price_cents" INTEGER NOT NULL,
    "total_cents" INTEGER NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'EUR',
    "buyer_name" VARCHAR(120),
    "buyer_email" VARCHAR(320),
    "locale" VARCHAR(10),
    "hold_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "expired_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" VARCHAR(300),
    "purged_at" TIMESTAMPTZ(3),
    "checked_in_at" TIMESTAMPTZ(3),
    "arrived_count" INTEGER,
    "checked_in_by" UUID,
    "check_in_method" VARCHAR(10),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ticket_types_tenant_id_activity_id_idx" ON "ticket_types"("tenant_id", "activity_id");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_types_tenant_id_id_key" ON "ticket_types"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "ticket_orders_tenant_id_activity_id_status_idx" ON "ticket_orders"("tenant_id", "activity_id", "status");

-- CreateIndex
CREATE INDEX "ticket_orders_tenant_id_ticket_type_id_idx" ON "ticket_orders"("tenant_id", "ticket_type_id");

-- CreateIndex
CREATE INDEX "ticket_orders_tenant_id_member_id_idx" ON "ticket_orders"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "ticket_orders_status_hold_expires_at_idx" ON "ticket_orders"("status", "hold_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_orders_tenant_id_id_key" ON "ticket_orders"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "payments_tenant_id_ticket_order_id_idx" ON "payments"("tenant_id", "ticket_order_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_tenant_id_ticket_order_id_fkey" FOREIGN KEY ("tenant_id", "ticket_order_id") REFERENCES "ticket_orders"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ticket_types" ADD CONSTRAINT "ticket_types_tenant_id_activity_id_fkey" FOREIGN KEY ("tenant_id", "activity_id") REFERENCES "activities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ticket_orders" ADD CONSTRAINT "ticket_orders_tenant_id_activity_id_fkey" FOREIGN KEY ("tenant_id", "activity_id") REFERENCES "activities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ticket_orders" ADD CONSTRAINT "ticket_orders_tenant_id_ticket_type_id_fkey" FOREIGN KEY ("tenant_id", "ticket_type_id") REFERENCES "ticket_types"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ticket_orders" ADD CONSTRAINT "ticket_orders_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;


-- Invariants Prisma cannot express.
ALTER TABLE "ticket_types" ADD CONSTRAINT "ticket_types_counts_check"
  CHECK ("price_cents" >= 0 AND "taken_count" >= 0 AND ("quota" IS NULL OR "quota" >= 0) AND "max_per_order" BETWEEN 1 AND 20);
ALTER TABLE "ticket_orders" ADD CONSTRAINT "ticket_orders_amounts_check"
  CHECK ("quantity" > 0 AND "unit_price_cents" >= 0 AND "total_cents" = "unit_price_cents" * "quantity");
