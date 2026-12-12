-- =============================================================================
-- Migration 023: Services foundation (Sunday school / preparatory)
-- Additive and idempotent. Existing classes, children, attendance and
-- assignments are preserved; every current class is attached to Sunday school.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- New grade labels. `ALTER TYPE ... ADD VALUE` must commit outside the
-- surrounding transaction; the migration runner applies these DO blocks first.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'classes_grade_enum') THEN
    ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'prep_first';
    ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'prep_second';
    ALTER TYPE "classes_grade_enum" ADD VALUE IF NOT EXISTS 'prep_third';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'users_grades_enum') THEN
    ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'prep_first';
    ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'prep_second';
    ALTER TYPE "users_grades_enum" ADD VALUE IF NOT EXISTS 'prep_third';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Services available to this church (one tenant database per church).
-- Sunday school is active for every existing church; preparatory starts
-- inactive and is enabled from the Super Admin dashboard.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "services" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "key" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "isActive" boolean NOT NULL DEFAULT false,
  "sortOrder" integer NOT NULL DEFAULT 0,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CHK_services_key" CHECK ("key" IN ('sunday_school', 'preparatory', 'secondary'))
);

INSERT INTO "services" ("id", "key", "name", "isActive", "sortOrder")
VALUES
  (uuid_generate_v4(), 'sunday_school', 'Sunday School', true, 1),
  (uuid_generate_v4(), 'preparatory', 'Preparatory', false, 2)
ON CONFLICT ("key") DO NOTHING;

-- ---------------------------------------------------------------------------
-- Attach classes to a service. Nullable during the migration for compatibility:
-- the application treats a missing serviceId as Sunday school.
-- ---------------------------------------------------------------------------
ALTER TABLE "classes" ADD COLUMN IF NOT EXISTS "serviceId" uuid;

DO $$ BEGIN
  ALTER TABLE "classes"
    ADD CONSTRAINT "FK_classes_service"
    FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

UPDATE "classes"
SET "serviceId" = (SELECT "id" FROM "services" WHERE "key" = 'sunday_school')
WHERE "serviceId" IS NULL;

CREATE INDEX IF NOT EXISTS "IDX_classes_service" ON "classes" ("serviceId");

-- ---------------------------------------------------------------------------
-- Per-service membership and role. Priests are deliberately not seeded here:
-- a priest keeps church-wide visibility across every active service.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "user_service_memberships" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "serviceId" uuid NOT NULL REFERENCES "services"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "decidedBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decidedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CHK_user_service_memberships_role"
    CHECK ("role" IN ('admin', 'servant', 'class_leader')),
  CONSTRAINT "CHK_user_service_memberships_status"
    CHECK ("status" IN ('pending', 'active', 'rejected'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_user_service_memberships_user_service"
  ON "user_service_memberships" ("userId", "serviceId");
CREATE INDEX IF NOT EXISTS "IDX_user_service_memberships_service_status"
  ON "user_service_memberships" ("serviceId", "status");

-- Backfill every current non-priest user as an active Sunday-school member with
-- the role they already hold. Never overwrites an existing membership.
INSERT INTO "user_service_memberships" ("userId", "serviceId", "role", "status")
SELECT u."id",
       s."id",
       CASE
         WHEN u."role" = 'admin' THEN 'admin'
         WHEN EXISTS (
           SELECT 1 FROM "servants" sv
           WHERE sv."userId" = u."id" AND sv."role" = 'قائد فصل'
         ) THEN 'class_leader'
         ELSE 'servant'
       END,
       'active'
FROM "users" u
CROSS JOIN "services" s
WHERE s."key" = 'sunday_school'
  AND u."role" <> 'priest'
  AND NOT EXISTS (
    SELECT 1 FROM "servants" sv
    WHERE sv."userId" = u."id" AND sv."role" = 'أب كاهن'
  )
ON CONFLICT ("userId", "serviceId") DO NOTHING;

INSERT INTO "tenant_migrations" ("name") VALUES ('023_services_foundation')
ON CONFLICT ("name") DO NOTHING;
