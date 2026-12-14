-- =============================================================================
-- Migration 024: Secondary service
--
-- Completes the three-service model reserved by migration 023. The service row
-- is inserted inactive: activating it stays an explicit Super Admin action.
-- Grades are added to the same enums used by the other services.
--
-- Additive and idempotent. No class, child, attendance or history row is
-- modified, and no existing grade changes meaning.
-- =============================================================================

-- `ALTER TYPE ... ADD VALUE` must run outside a transaction; the migration
-- runner applies DO blocks first, matching migrations 021 and 023.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'classes_grade_enum') THEN
    ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'secondary_first';
    ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'secondary_second';
    ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'secondary_third';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'users_grades_enum') THEN
    ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'secondary_first';
    ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'secondary_second';
    ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'secondary_third';
  END IF;
END $$;

-- The services registry exists from migration 023. The guard keeps this file
-- harmless if it is ever applied to an older database by mistake.
DO $$
BEGIN
  IF to_regclass('public.services') IS NOT NULL THEN
    INSERT INTO "services" ("id", "key", "name", "isActive", "sortOrder")
    VALUES (uuid_generate_v4(), 'secondary', 'Secondary', false, 3)
    ON CONFLICT ("key") DO NOTHING;
  END IF;
END $$;

INSERT INTO "tenant_migrations" ("name") VALUES ('024_secondary_service')
ON CONFLICT ("name") DO NOTHING;
