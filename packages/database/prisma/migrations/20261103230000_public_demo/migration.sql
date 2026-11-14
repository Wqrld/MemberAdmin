-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "demo_expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "demo_template_id" UUID,
ADD COLUMN     "is_demo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "demo_mailbox_messages" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "to_email" VARCHAR(320) NOT NULL,
    "from_name" VARCHAR(200),
    "subject" VARCHAR(500) NOT NULL,
    "html" TEXT NOT NULL,
    "text" TEXT,
    "attachments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "demo_mailbox_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "demo_mailbox_messages_tenant_id_created_at_idx" ON "demo_mailbox_messages"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "tenants_demo_expires_at_idx" ON "tenants"("demo_expires_at");

-- AddForeignKey
ALTER TABLE "demo_mailbox_messages" ADD CONSTRAINT "demo_mailbox_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

