-- CreateEnum
CREATE TYPE "ResignationStatus" AS ENUM ('PENDING', 'APPROVED', 'APPLIED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('UPLOADED', 'VALIDATED', 'QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'IMPORT';

-- CreateTable
CREATE TABLE "saved_filters" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "owner_id" UUID,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "entity" VARCHAR(20) NOT NULL DEFAULT 'MEMBER',
    "definition" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "saved_filters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consents" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "purpose" VARCHAR(60) NOT NULL,
    "given_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMPTZ(3),
    "source" VARCHAR(20) NOT NULL,
    "source_ref" VARCHAR(100),
    "text_version" VARCHAR(40),
    "text_snapshot" VARCHAR(500),

    CONSTRAINT "consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resignation_requests" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "status" "ResignationStatus" NOT NULL DEFAULT 'PENDING',
    "desired_end_date" TIMESTAMPTZ(3) NOT NULL,
    "reason" VARCHAR(1000),
    "effective_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(1000),
    "applied_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "resignation_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signup_forms" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "slug" VARCHAR(63) NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "intro_text" TEXT,
    "tier_id" UUID,
    "custom_field_ids" UUID[],
    "consents" JSONB NOT NULL DEFAULT '[]',
    "requires_approval" BOOLEAN,
    "payment_on_signup" BOOLEAN NOT NULL DEFAULT false,
    "mandate_on_signup" BOOLEAN NOT NULL DEFAULT false,
    "embed_allowed_origins" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "signup_forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_jobs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "preset" VARCHAR(20) NOT NULL DEFAULT 'GENERIC',
    "sheet" VARCHAR(100),
    "status" "ImportStatus" NOT NULL DEFAULT 'UPLOADED',
    "headers" JSONB NOT NULL DEFAULT '[]',
    "sample" JSONB NOT NULL DEFAULT '[]',
    "mapping" JSONB NOT NULL DEFAULT '{}',
    "options" JSONB NOT NULL DEFAULT '{}',
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "processed_rows" INTEGER NOT NULL DEFAULT 0,
    "report" JSONB,
    "result" JSONB,
    "error" TEXT,
    "requested_by_id" UUID,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "saved_filters_tenant_id_entity_owner_id_idx" ON "saved_filters"("tenant_id", "entity", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "saved_filters_tenant_id_id_key" ON "saved_filters"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "consents_tenant_id_member_id_purpose_idx" ON "consents"("tenant_id", "member_id", "purpose");

-- CreateIndex
CREATE INDEX "consents_tenant_id_purpose_withdrawn_at_idx" ON "consents"("tenant_id", "purpose", "withdrawn_at");

-- CreateIndex
CREATE INDEX "resignation_requests_tenant_id_status_idx" ON "resignation_requests"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "resignation_requests_tenant_id_member_id_idx" ON "resignation_requests"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "resignation_requests_status_effective_at_idx" ON "resignation_requests"("status", "effective_at");

-- CreateIndex
CREATE UNIQUE INDEX "signup_forms_tenant_id_id_key" ON "signup_forms"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "signup_forms_tenant_id_slug_key" ON "signup_forms"("tenant_id", "slug");

-- CreateIndex
CREATE INDEX "import_jobs_tenant_id_status_idx" ON "import_jobs"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "import_jobs_tenant_id_id_key" ON "import_jobs"("tenant_id", "id");

-- AddForeignKey
ALTER TABLE "saved_filters" ADD CONSTRAINT "saved_filters_tenant_id_owner_id_fkey" FOREIGN KEY ("tenant_id", "owner_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "consents" ADD CONSTRAINT "consents_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "resignation_requests" ADD CONSTRAINT "resignation_requests_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "signup_forms" ADD CONSTRAINT "signup_forms_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signup_forms" ADD CONSTRAINT "signup_forms_tenant_id_tier_id_fkey" FOREIGN KEY ("tenant_id", "tier_id") REFERENCES "membership_tiers"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_tenant_id_file_id_fkey" FOREIGN KEY ("tenant_id", "file_id") REFERENCES "files"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;
