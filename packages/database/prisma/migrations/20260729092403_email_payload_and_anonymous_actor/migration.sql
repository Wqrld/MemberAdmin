-- AlterEnum
ALTER TYPE "ActorType" ADD VALUE 'ANONYMOUS';

-- AlterTable
ALTER TABLE "email_messages" ADD COLUMN     "payload" JSONB;
