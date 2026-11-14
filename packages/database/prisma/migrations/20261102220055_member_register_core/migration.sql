-- AlterTable
ALTER TABLE "member_group_memberships" ADD COLUMN     "ended_at" TIMESTAMPTZ(3),
ADD COLUMN     "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "members" ADD COLUMN     "account_holder" VARCHAR(200),
ADD COLUMN     "bic" VARCHAR(11),
ADD COLUMN     "iban_encrypted" BYTEA,
ADD COLUMN     "iban_hash" VARCHAR(64);

-- CreateTable
CREATE TABLE "member_status_changes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "from_status" "MemberStatus",
    "to_status" "MemberStatus" NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_by" UUID,
    "changed_by_label" VARCHAR(200),
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_notes" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "author_id" UUID,
    "author_label" VARCHAR(200) NOT NULL,
    "body" VARCHAR(5000) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "member_status_changes_tenant_id_member_id_effective_at_idx" ON "member_status_changes"("tenant_id", "member_id", "effective_at");

-- CreateIndex
CREATE INDEX "member_notes_tenant_id_member_id_created_at_idx" ON "member_notes"("tenant_id", "member_id", "created_at");

-- CreateIndex
CREATE INDEX "members_tenant_id_iban_hash_idx" ON "members"("tenant_id", "iban_hash");

-- CreateIndex
CREATE INDEX "members_tenant_id_deleted_at_idx" ON "members"("tenant_id", "deleted_at");

-- AddForeignKey
ALTER TABLE "member_status_changes" ADD CONSTRAINT "member_status_changes_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "member_notes" ADD CONSTRAINT "member_notes_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Existing group memberships started when they were added.
UPDATE "member_group_memberships" SET "started_at" = "added_at";
