-- Optional modules per association. NULL = every module on (existing associations keep everything).
ALTER TABLE "tenants" ADD COLUMN "modules" JSONB;
