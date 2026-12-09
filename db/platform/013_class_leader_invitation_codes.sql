-- =============================================================================
-- Migration 013: Class-scoped, single-use Class Leader invitation codes
--
-- A Class Leader invitation is issued by a church administrator or priest for
-- exactly one class. The class id belongs to the church tenant database, so the
-- platform row stores it together with a display-name snapshot. Registration
-- re-validates the class inside the resolved tenant before assigning anything.
--
-- Additive and idempotent. Never applied automatically to production.
-- =============================================================================

ALTER TABLE "church_codes"
  ADD COLUMN IF NOT EXISTS "classId" uuid,
  ADD COLUMN IF NOT EXISTS "className" varchar(160);

DO $$ BEGIN
  ALTER TABLE "church_codes" DROP CONSTRAINT IF EXISTS "CHK_church_codes_purpose";
  ALTER TABLE "church_codes"
    ADD CONSTRAINT "CHK_church_codes_purpose"
    CHECK ("purpose" IN ('join', 'admin', 'priest', 'class_leader'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A class-scoped invitation is meaningless without its class.
DO $$ BEGIN
  ALTER TABLE "church_codes"
    ADD CONSTRAINT "CHK_church_codes_class_scope"
    CHECK ("purpose" <> 'class_leader' OR "classId" IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "IDX_church_codes_class"
  ON "church_codes" ("classId")
  WHERE "classId" IS NOT NULL;

INSERT INTO "platform_migrations" ("name")
VALUES ('013_class_leader_invitation_codes')
ON CONFLICT ("name") DO NOTHING;
