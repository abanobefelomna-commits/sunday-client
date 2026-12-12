-- =============================================================================
-- Migration 016: Service-bound administrator codes
--
-- A NULL `serviceKey` keeps the legacy meaning (an administrator for Sunday
-- school). A non-null value binds the single-use administrator code to one
-- service inside the church's tenant database.
--
-- Additive and idempotent. Existing codes remain valid and unchanged.
-- =============================================================================

ALTER TABLE "church_codes"
  ADD COLUMN IF NOT EXISTS "serviceKey" text;

DO $$ BEGIN
  ALTER TABLE "church_codes"
    ADD CONSTRAINT "CHK_church_codes_service_key"
    CHECK ("serviceKey" IS NULL OR "serviceKey" IN ('sunday_school', 'preparatory', 'secondary'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "IDX_church_codes_service"
  ON "church_codes" ("churchId", "serviceKey")
  WHERE "serviceKey" IS NOT NULL;

INSERT INTO "platform_migrations" ("name")
VALUES ('016_church_codes_service_key')
ON CONFLICT ("name") DO NOTHING;
