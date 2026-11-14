-- CreateEnum
CREATE TYPE "TeamStaffRole" AS ENUM ('TRAINER', 'CAPTAIN');

-- CreateEnum
CREATE TYPE "TeamAttendanceStatus" AS ENUM ('PRESENT', 'ABSENT', 'EXCUSED');

-- AlterTable
ALTER TABLE "activities" ADD COLUMN     "team_id" UUID;

-- AlterTable
ALTER TABLE "activity_series" ADD COLUMN     "team_id" UUID;

-- CreateTable
CREATE TABLE "team_seasons" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_seasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teams" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "season_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "previous_team_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_staff" (
    "tenant_id" UUID NOT NULL,
    "team_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role" "TeamStaffRole" NOT NULL,
    "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_staff_pkey" PRIMARY KEY ("tenant_id","team_id","member_id")
);

-- CreateTable
CREATE TABLE "team_attendance" (
    "tenant_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "status" "TeamAttendanceStatus" NOT NULL,
    "reason" VARCHAR(200),
    "marked_by" UUID,
    "marked_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_attendance_pkey" PRIMARY KEY ("tenant_id","activity_id","member_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "team_seasons_tenant_id_id_key" ON "team_seasons"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "team_seasons_tenant_id_name_key" ON "team_seasons"("tenant_id", "name");

-- CreateIndex
CREATE INDEX "teams_tenant_id_season_id_idx" ON "teams"("tenant_id", "season_id");

-- CreateIndex
CREATE UNIQUE INDEX "teams_tenant_id_id_key" ON "teams"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "teams_tenant_id_group_id_key" ON "teams"("tenant_id", "group_id");

-- CreateIndex
CREATE INDEX "team_staff_tenant_id_member_id_idx" ON "team_staff"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "team_attendance_tenant_id_member_id_idx" ON "team_attendance"("tenant_id", "member_id");

-- CreateIndex
CREATE INDEX "activities_tenant_id_team_id_starts_at_idx" ON "activities"("tenant_id", "team_id", "starts_at");

-- AddForeignKey
ALTER TABLE "activity_series" ADD CONSTRAINT "activity_series_tenant_id_team_id_fkey" FOREIGN KEY ("tenant_id", "team_id") REFERENCES "teams"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_tenant_id_team_id_fkey" FOREIGN KEY ("tenant_id", "team_id") REFERENCES "teams"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "team_seasons" ADD CONSTRAINT "team_seasons_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_tenant_id_season_id_fkey" FOREIGN KEY ("tenant_id", "season_id") REFERENCES "team_seasons"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_tenant_id_group_id_fkey" FOREIGN KEY ("tenant_id", "group_id") REFERENCES "member_groups"("tenant_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "team_staff" ADD CONSTRAINT "team_staff_tenant_id_team_id_fkey" FOREIGN KEY ("tenant_id", "team_id") REFERENCES "teams"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "team_staff" ADD CONSTRAINT "team_staff_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "team_attendance" ADD CONSTRAINT "team_attendance_tenant_id_activity_id_fkey" FOREIGN KEY ("tenant_id", "activity_id") REFERENCES "activities"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "team_attendance" ADD CONSTRAINT "team_attendance_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

