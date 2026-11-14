-- QR / manual check-in at the door. activities and activity_signups already have RLS.
ALTER TABLE "activity_signups"
  ADD COLUMN "arrived_count" INTEGER,
  ADD COLUMN "checked_in_by" UUID,
  ADD COLUMN "check_in_method" VARCHAR(10);

ALTER TABLE "activities"
  ADD COLUMN "walk_in_guest_count" INTEGER NOT NULL DEFAULT 0;
