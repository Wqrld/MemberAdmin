-- CreateTable
CREATE TABLE "tenant_setup_state" (
    "tenant_id" UUID NOT NULL,
    "steps" JSONB NOT NULL DEFAULT '{}',
    "hidden_at" TIMESTAMPTZ(3),
    "test_email_sent_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tenant_setup_state_pkey" PRIMARY KEY ("tenant_id")
);

-- AddForeignKey
ALTER TABLE "tenant_setup_state" ADD CONSTRAINT "tenant_setup_state_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
