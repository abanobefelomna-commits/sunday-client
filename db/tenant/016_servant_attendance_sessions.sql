-- =============================================================================
-- Migration 016: Servant attendance meetings
--
-- Servant attendance is no longer tied to a single Friday service. Every
-- meeting (any weekday, any activity) is a session, and records belong to a
-- session. The migration is additive and idempotent:
--   * no row is deleted;
--   * existing attendance rows are attached to a backfilled "default" session;
--   * the old (servantId, date) uniqueness is replaced by
--     (sessionId, servantId) so more than one meeting per day is possible.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Meeting sessions.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "servant_attendance_sessions" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "churchId" uuid NOT NULL REFERENCES "tenant_identity"("churchId") ON DELETE CASCADE,
  "classId" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "date" date NOT NULL,
  -- Stable identifier of the meeting inside one class/day. The UI uses
  -- 'default' for the main meeting and generated keys for extra meetings.
  "meetingKey" varchar(40) NOT NULL DEFAULT 'default',
  "title" varchar(160),
  "notes" varchar(500),
  "createdBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updatedBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "UQ_servant_attendance_sessions_class_date_meeting"
    UNIQUE ("classId", "date", "meetingKey")
);

CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_sessions_church_date"
  ON "servant_attendance_sessions" ("churchId", "date" DESC);

CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_sessions_class_date"
  ON "servant_attendance_sessions" ("classId", "date" DESC);

-- ---------------------------------------------------------------------------
-- 2. Session/church references on attendance rows.
-- ---------------------------------------------------------------------------
ALTER TABLE "servant_attendance" ADD COLUMN IF NOT EXISTS "churchId" uuid;
ALTER TABLE "servant_attendance" ADD COLUMN IF NOT EXISTS "sessionId" uuid;
ALTER TABLE "servant_attendance" ADD COLUMN IF NOT EXISTS "updatedBy" uuid;

UPDATE "servant_attendance"
SET "churchId" = (SELECT "churchId" FROM "tenant_identity" LIMIT 1)
WHERE "churchId" IS NULL
  AND EXISTS (SELECT 1 FROM "tenant_identity");

-- Attach every legacy row to a single default meeting for its class/day.
INSERT INTO "servant_attendance_sessions"
  ("id", "churchId", "classId", "date", "meetingKey", "createdBy", "createdAt", "updatedAt")
SELECT uuid_generate_v4(), a."churchId", a."classId", a."date", 'default',
       -- MIN() has no uuid aggregate; cast to text for the deterministic pick.
       MIN(a."recordedBy"::text)::uuid, MIN(a."createdAt"), now()
FROM "servant_attendance" a
WHERE a."sessionId" IS NULL AND a."churchId" IS NOT NULL
GROUP BY a."churchId", a."classId", a."date"
ON CONFLICT ("classId", "date", "meetingKey") DO NOTHING;

UPDATE "servant_attendance" a
SET "sessionId" = s."id"
FROM "servant_attendance_sessions" s
WHERE a."sessionId" IS NULL
  AND s."classId" = a."classId"
  AND s."date" = a."date"
  AND s."meetingKey" = 'default';

DO $$ BEGIN
  ALTER TABLE "servant_attendance"
    ADD CONSTRAINT "FK_servant_attendance_session"
    FOREIGN KEY ("sessionId") REFERENCES "servant_attendance_sessions"("id")
    ON DELETE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "servant_attendance" VALIDATE CONSTRAINT "FK_servant_attendance_session";

DO $$ BEGIN
  ALTER TABLE "servant_attendance"
    ADD CONSTRAINT "FK_servant_attendance_church"
    FOREIGN KEY ("churchId") REFERENCES "tenant_identity"("churchId")
    ON DELETE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "servant_attendance" VALIDATE CONSTRAINT "FK_servant_attendance_church";

DO $$ BEGIN
  ALTER TABLE "servant_attendance"
    ADD CONSTRAINT "FK_servant_attendance_updatedBy"
    FOREIGN KEY ("updatedBy") REFERENCES "users"("id")
    ON DELETE SET NULL NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "servant_attendance" VALIDATE CONSTRAINT "FK_servant_attendance_updatedBy";

-- ---------------------------------------------------------------------------
-- 3. Uniqueness: one row per servant per meeting, not per day.
-- ---------------------------------------------------------------------------
ALTER TABLE "servant_attendance"
  DROP CONSTRAINT IF EXISTS "UQ_servant_attendance_servant_date";

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_servant_attendance_session_servant"
  ON "servant_attendance" ("sessionId", "servantId")
  WHERE "sessionId" IS NOT NULL;

-- Legacy rows that could not be linked to a session (no tenant identity at
-- migration time) keep the safe one-per-day guarantee.
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_servant_attendance_legacy_servant_date"
  ON "servant_attendance" ("servantId", "date")
  WHERE "sessionId" IS NULL;

-- ---------------------------------------------------------------------------
-- 4. Scoped indexes.
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_church_class_date"
  ON "servant_attendance" ("churchId", "classId", "date" DESC);

CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_church_servant_date"
  ON "servant_attendance" ("churchId", "servantId", "date" DESC);

CREATE INDEX IF NOT EXISTS "IDX_servant_attendance_session"
  ON "servant_attendance" ("sessionId");

INSERT INTO "tenant_migrations" ("name") VALUES ('016_servant_attendance_sessions')
ON CONFLICT ("name") DO NOTHING;
