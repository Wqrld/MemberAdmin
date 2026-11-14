-- AlterTable
ALTER TABLE "api_keys" ADD COLUMN     "api_version" VARCHAR(10),
ADD COLUMN     "membership_tier_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "role_id" UUID;

