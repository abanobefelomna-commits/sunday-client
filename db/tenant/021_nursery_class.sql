-- =============================================================================
-- Migration 021: Nursery grade
-- Adds a nursery class before the first-primary class for every church.
-- Safe, additive, idempotent. Existing class ids, children, attendance,
-- assignments and history are preserved; only default sortOrder values shift.
-- =============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'classes_grade_enum') THEN
    ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'nursery';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'users_grades_enum') THEN
    ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'nursery';
  END IF;
END $$;

-- Shift the existing default classes down one place only when this church does
-- not have a nursery class yet, so re-running the migration never reorders.
DO $$
DECLARE
  has_nursery boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM "classes"
    WHERE "grade"::text = 'nursery' AND "deletedAt" IS NULL
  ) INTO has_nursery;

  IF NOT has_nursery THEN
    UPDATE "classes"
    SET "sortOrder" = "sortOrder" + 1
    WHERE "grade"::text IN ('first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'general');
  END IF;
END $$;

INSERT INTO "classes"
  ("id", "churchId", "name", "nameKey", "grade", "academicYear", "isActive", "sortOrder", "createdAt", "updatedAt")
SELECT uuid_generate_v4(), ti."churchId", 'Nursery', 'nursery', 'nursery', 'عام', true, 1, now(), now()
FROM "tenant_identity" ti
WHERE NOT EXISTS (
  SELECT 1 FROM "classes" existing
  WHERE existing."churchId" = ti."churchId"
    AND existing."grade"::text = 'nursery'
    AND existing."deletedAt" IS NULL
)
ON CONFLICT DO NOTHING;

INSERT INTO "tenant_migrations" ("name") VALUES ('021_nursery_class')
ON CONFLICT ("name") DO NOTHING;
