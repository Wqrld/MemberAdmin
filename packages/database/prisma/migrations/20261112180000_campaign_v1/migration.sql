-- Campaign V1: reply-to, completion time, and a SKIPPED status for mails withheld after queueing.
ALTER TYPE "EmailStatus" ADD VALUE IF NOT EXISTS 'SKIPPED';

ALTER TABLE "email_campaigns" ADD COLUMN "reply_to" VARCHAR(320);
ALTER TABLE "email_campaigns" ADD COLUMN "completed_at" TIMESTAMPTZ(3);
