-- =============================================================================
-- Migration 019: Major Upgrade v2 — Multi-Class-Leader support, unified RBAC
-- permissions, class-scoped News feed, Likes, Comments, and Post Reports.
--
-- Additive and idempotent. NOT executed automatically against Production;
-- apply through the approved tenant migration pipeline when ready.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Grant reports.read to SERVANT so unified navigation and class-scoped
--    analytics work cleanly for all roles (server enforces class-only scope).
-- ---------------------------------------------------------------------------
INSERT INTO "role_permissions" ("roleId", "permissionCode")
SELECT r."id", p."code"
FROM "roles" r
JOIN "permissions" p ON p."code" = 'reports.read'
WHERE r."code" = 'SERVANT'
ON CONFLICT ("roleId", "permissionCode") DO NOTHING;

-- Backfill missing user_roles for registered users created before role sync.
INSERT INTO "user_roles" ("userId", "roleId")
SELECT u."id", r."id"
FROM "users" u
LEFT JOIN "servants" s ON s."userId" = u."id"
JOIN "roles" r ON r."code" = CASE
  WHEN u."role" = 'admin' OR u."servantRole" IN ('admin', 'مسؤول') THEN 'ADMIN'
  WHEN u."role" = 'priest' OR u."servantRole" IN ('priest', 'أب كاهن') THEN 'PRIEST'
  WHEN u."servantRole" IN ('class_leader', 'قائد فصل') THEN 'CLASS_LEADER'
  WHEN s."role" = 'مسؤول' THEN 'ADMIN'
  WHEN s."role" = 'أب كاهن' THEN 'PRIEST'
  WHEN s."role" IN ('مشرف', 'خادم رئيسي') THEN 'SUPERVISOR'
  WHEN s."role" = 'قائد فصل' THEN 'CLASS_LEADER'
  ELSE 'SERVANT'
END
WHERE NOT EXISTS (
  SELECT 1 FROM "user_roles" ur WHERE ur."userId" = u."id"
)
ON CONFLICT ("userId", "roleId") DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Support multiple Class Leaders per church AND per class while keeping
--    classes."leadServantId" intact as primary/legacy class lead reference.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "class_leaders" (
  "classId" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "servantsId" uuid NOT NULL REFERENCES "servants"("id") ON DELETE CASCADE,
  "assignedBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("classId", "servantsId")
);

CREATE INDEX IF NOT EXISTS "IDX_class_leaders_servant"
  ON "class_leaders" ("servantsId", "classId");

CREATE INDEX IF NOT EXISTS "IDX_class_leaders_class"
  ON "class_leaders" ("classId", "servantsId");

INSERT INTO "class_leaders" ("classId", "servantsId")
SELECT c."id", c."leadServantId"
FROM "classes" c
JOIN "servants" s ON s."id" = c."leadServantId"
WHERE c."leadServantId" IS NOT NULL
ON CONFLICT ("classId", "servantsId") DO NOTHING;

INSERT INTO "class_leaders" ("classId", "servantsId")
SELECT sc."classesId", sc."servantsId"
FROM "servants_classes" sc
JOIN "servants" s ON s."id" = sc."servantsId"
WHERE s."role"::text = 'قائد فصل'
ON CONFLICT ("classId", "servantsId") DO NOTHING;

CREATE OR REPLACE FUNCTION "cleanup_class_leaders_on_membership_delete"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM "class_leaders"
  WHERE "classId" = OLD."classesId"
    AND "servantsId" = OLD."servantsId";
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS "TRG_servants_classes_cleanup_class_leaders" ON "servants_classes";
CREATE TRIGGER "TRG_servants_classes_cleanup_class_leaders"
AFTER DELETE ON "servants_classes"
FOR EACH ROW EXECUTE FUNCTION "cleanup_class_leaders_on_membership_delete"();

CREATE OR REPLACE FUNCTION "cleanup_class_leaders_on_role_change"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."role"::text <> 'قائد فصل' THEN
    DELETE FROM "class_leaders"
    WHERE "servantsId" = NEW."id";
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "TRG_servants_cleanup_class_leaders" ON "servants";
CREATE TRIGGER "TRG_servants_cleanup_class_leaders"
AFTER UPDATE OF "role" ON "servants"
FOR EACH ROW EXECUTE FUNCTION "cleanup_class_leaders_on_role_change"();

-- ---------------------------------------------------------------------------
-- 3. Class-scoped News posts + Social interactions (Likes, Comments, Reports)
-- ---------------------------------------------------------------------------
ALTER TABLE "news"
  ADD COLUMN IF NOT EXISTS "classId" uuid REFERENCES "classes"("id") ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS "IDX_news_class_created"
  ON "news" ("classId", "isPinned" DESC, "createdAt" DESC);

CREATE TABLE IF NOT EXISTS "news_likes" (
  "postId" uuid NOT NULL REFERENCES "news"("id") ON DELETE CASCADE,
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("postId", "userId")
);

CREATE INDEX IF NOT EXISTS "IDX_news_likes_user"
  ON "news_likes" ("userId", "postId");

CREATE TABLE IF NOT EXISTS "news_comments" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "postId" uuid NOT NULL REFERENCES "news"("id") ON DELETE CASCADE,
  "authorId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "body" text NOT NULL CHECK (char_length(trim("body")) BETWEEN 1 AND 2000),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "deletedAt" timestamptz
);

CREATE INDEX IF NOT EXISTS "IDX_news_comments_post"
  ON "news_comments" ("postId", "createdAt" ASC)
  WHERE "deletedAt" IS NULL;

CREATE TABLE IF NOT EXISTS "news_reports" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "postId" uuid NOT NULL REFERENCES "news"("id") ON DELETE CASCADE,
  "reporterId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "reason" varchar(40) NOT NULL
    CHECK ("reason" IN ('inappropriate', 'inaccurate', 'spam', 'harassment', 'other')),
  "details" text,
  "status" varchar(20) NOT NULL DEFAULT 'pending'
    CHECK ("status" IN ('pending', 'reviewed', 'resolved', 'dismissed')),
  "resolutionNote" text,
  "reviewedBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "reviewedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_news_reports_status"
  ON "news_reports" ("status", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "IDX_news_reports_post"
  ON "news_reports" ("postId", "createdAt" DESC);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_news_reports_open_user_post"
  ON "news_reports" ("postId", "reporterId")
  WHERE "status" IN ('pending', 'reviewed');

-- ---------------------------------------------------------------------------
-- 4. Expand notifications_type_check for social/class news & post reports
-- ---------------------------------------------------------------------------
ALTER TABLE "notifications" DROP CONSTRAINT IF EXISTS "notifications_type_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_check"
  CHECK ("type" IN (
    'follow_up_assigned',
    'follow_up_overdue',
    'follow_up_completed',
    'attendance_alert',
    'church_code',
    'class_problem_new',
    'news_published',
    'video_post_published',
    'church_announcement',
    'synaxarium_daily',
    'news_post_class',
    'news_comment_new',
    'news_report_new'
  ));

INSERT INTO "tenant_migrations" ("name") VALUES ('019_upgrade_v2')
ON CONFLICT ("name") DO NOTHING;
