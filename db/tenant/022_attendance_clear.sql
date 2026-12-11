-- =============================================================================
-- Migration 022: Attendance clear operations in the offline sync log
-- A sync operation may now clear a recorded status instead of marking one.
-- Safe, additive, idempotent.
-- =============================================================================

ALTER TABLE "attendance_sync_operations" ALTER COLUMN "status" DROP NOT NULL;

ALTER TABLE "attendance_sync_operations"
  ADD COLUMN IF NOT EXISTS "action" varchar(10) NOT NULL DEFAULT 'mark';

DO $$ BEGIN
  ALTER TABLE "attendance_sync_operations"
    ADD CONSTRAINT "CHK_attendance_sync_ops_action"
    CHECK ("action" IN ('mark', 'clear'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

INSERT INTO "tenant_migrations" ("name") VALUES ('022_attendance_clear')
ON CONFLICT ("name") DO NOTHING;
