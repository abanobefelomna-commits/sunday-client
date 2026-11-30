-- =============================================================================
-- Migration 015: Class spaces (responsible priests, issue follow-up, library)
-- Additive and idempotent. NOT executed by this implementation task; apply it
-- through the normal tenant migration pipeline only after explicit approval.
-- =============================================================================

-- Who receives the class inbox. A class may have more than one responsible
-- priest; only these priests are notified about new issues in the class.
CREATE TABLE IF NOT EXISTS "class_priests" (
  "classId" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "churchId" uuid NOT NULL REFERENCES "tenant_identity"("churchId") ON DELETE CASCADE,
  "addedById" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("classId", "userId")
);
CREATE INDEX IF NOT EXISTS "IDX_class_priests_user"
  ON "class_priests" ("churchId", "userId");

-- The priests responsible for one issue, snapshotted when the servant sends
-- it. Snapshotting keeps old issues with their original recipients when the
-- class priest assignment changes later.
CREATE TABLE IF NOT EXISTS "class_problem_assignees" (
  "problemId" uuid NOT NULL REFERENCES "class_problem_reports"("id") ON DELETE CASCADE,
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "churchId" uuid NOT NULL,
  "notifiedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("problemId", "userId")
);
CREATE INDEX IF NOT EXISTS "IDX_class_problem_assignees_user"
  ON "class_problem_assignees" ("churchId", "userId");

-- Conversation between the reporting servant and the responsible priest(s).
CREATE TABLE IF NOT EXISTS "class_problem_replies" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "problemId" uuid NOT NULL REFERENCES "class_problem_reports"("id") ON DELETE CASCADE,
  "authorId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "body" varchar(2000) NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_class_problem_replies_problem"
  ON "class_problem_replies" ("problemId", "createdAt" ASC);

-- Explicit church linkage for issue rows. The tenant database already
-- isolates churches, but the column makes every report provably tied to the
-- church resolved from the request host and is used by every query filter.
ALTER TABLE "class_problem_reports" ADD COLUMN IF NOT EXISTS "churchId" uuid;
UPDATE "class_problem_reports"
SET "churchId" = (SELECT "churchId" FROM "tenant_identity" LIMIT 1)
WHERE "churchId" IS NULL AND EXISTS (SELECT 1 FROM "tenant_identity");
CREATE INDEX IF NOT EXISTS "IDX_class_problem_reports_church"
  ON "class_problem_reports" ("churchId", "createdAt" DESC);

-- Deep link attached to in-app notifications. The push payload uses the same
-- link, so a notification always opens the exact issue inside its class.
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "link" varchar(300);
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check"
  CHECK ("type" IN (
    'follow_up_assigned',
    'follow_up_overdue',
    'follow_up_completed',
    'attendance_alert',
    'church_code',
    'class_problem_new'
  ));

ALTER TABLE "notification_preferences"
  ADD COLUMN IF NOT EXISTS "classProblems" boolean NOT NULL DEFAULT true;

ALTER TABLE "push_delivery_logs" DROP CONSTRAINT IF EXISTS "push_delivery_logs_scope_check";
ALTER TABLE "push_delivery_logs" ADD CONSTRAINT "push_delivery_logs_scope_check"
  CHECK ("scope" IN ('user', 'news', 'weekly', 'problem'));

-- Private class library. Files live in the tenant database (bytea) because
-- the project has no object-storage configuration; metadata and bytes are
-- always scoped by class + church. Soft delete keeps an audit trail.
CREATE TABLE IF NOT EXISTS "class_library_files" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "churchId" uuid NOT NULL REFERENCES "tenant_identity"("churchId") ON DELETE CASCADE,
  "classId" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "uploadedById" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "title" varchar(180) NOT NULL,
  "description" text,
  "category" varchar(30) NOT NULL DEFAULT 'lesson',
  "fileName" varchar(240) NOT NULL,
  "mimeType" varchar(120) NOT NULL,
  "sizeBytes" integer NOT NULL CHECK ("sizeBytes" > 0),
  "content" bytea NOT NULL,
  "deletedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "class_library_files_category_check"
    CHECK ("category" IN ('lesson', 'worksheet', 'activity', 'exam', 'reference', 'other'))
);
CREATE INDEX IF NOT EXISTS "IDX_class_library_files_class"
  ON "class_library_files" ("classId", "createdAt" DESC)
  WHERE "deletedAt" IS NULL;
CREATE INDEX IF NOT EXISTS "IDX_class_library_files_church"
  ON "class_library_files" ("churchId", "createdAt" DESC)
  WHERE "deletedAt" IS NULL;

INSERT INTO "tenant_migrations" ("name") VALUES ('015_class_spaces')
ON CONFLICT ("name") DO NOTHING;
