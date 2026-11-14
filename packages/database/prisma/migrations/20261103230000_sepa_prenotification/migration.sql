-- AlterTable
ALTER TABLE "billing_settings" ADD COLUMN     "collection_offset_days" INTEGER,
ADD COLUMN     "pre_notification_days" INTEGER NOT NULL DEFAULT 14;

-- AlterTable
ALTER TABLE "collection_items" ADD COLUMN     "pre_notified_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "planned_collection_date" DATE,
ADD COLUMN     "pre_notified_at" TIMESTAMPTZ(3),
ADD COLUMN     "pre_notified_cents" INTEGER;

