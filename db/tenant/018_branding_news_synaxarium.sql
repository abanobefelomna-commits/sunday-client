-- =============================================================================
-- Migration 018: News video, member locale, Synaxarium, quiet hours
--
-- Additive and idempotent. NOT executed by the implementation task; apply it
-- through the normal tenant migration pipeline only after explicit approval.
--
-- Video policy: only an external HTTPS URL is stored. Video bytes are never
-- written to PostgreSQL/Neon; no object storage is configured in this project.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. News video metadata (external URL only)
-- ---------------------------------------------------------------------------
ALTER TABLE "news"
  ADD COLUMN IF NOT EXISTS "videoUrl" text,
  ADD COLUMN IF NOT EXISTS "videoProvider" varchar(20),
  ADD COLUMN IF NOT EXISTS "videoId" varchar(64),
  ADD COLUMN IF NOT EXISTS "videoThumbnail" text;

DO $$ BEGIN
  ALTER TABLE "news" ADD CONSTRAINT "CHK_news_video_provider"
    CHECK ("videoProvider" IS NULL OR "videoProvider" IN ('youtube', 'vimeo', 'file'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- 2. Per-member locale (the cookie stays authoritative for the UI; this is a
--    server-side preference so notifications and e-mails can use it later).
-- ---------------------------------------------------------------------------
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "locale" varchar(8);

DO $$ BEGIN
  ALTER TABLE "users" ADD CONSTRAINT "CHK_users_locale"
    CHECK ("locale" IS NULL OR "locale" IN ('ar', 'en'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- 3. Notification preferences: Synaxarium + quiet hours
-- ---------------------------------------------------------------------------
ALTER TABLE "notification_preferences"
  ADD COLUMN IF NOT EXISTS "synaxarium" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "quietHoursEnabled" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "quietHoursStart" smallint NOT NULL DEFAULT 22,
  ADD COLUMN IF NOT EXISTS "quietHoursEnd" smallint NOT NULL DEFAULT 7;

DO $$ BEGIN
  ALTER TABLE "notification_preferences" ADD CONSTRAINT "CHK_notification_quiet_hours"
    CHECK ("quietHoursStart" BETWEEN 0 AND 23 AND "quietHoursEnd" BETWEEN 0 AND 23);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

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
    'synaxarium_daily'
  ));

ALTER TABLE "push_delivery_logs" DROP CONSTRAINT IF EXISTS "push_delivery_logs_scope_check";
ALTER TABLE "push_delivery_logs" ADD CONSTRAINT "push_delivery_logs_scope_check"
  CHECK ("scope" IN ('user', 'news', 'weekly', 'problem', 'synaxarium'));

-- ---------------------------------------------------------------------------
-- 4. Synaxarium content management
--
--    A row is only shown to members after an authorised church editor marks
--    it approved. Nothing is seeded: the church enters and reviews the text
--    from its own approved source. `status` makes the review workflow explicit.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "synaxarium_entries" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "copticMonth" smallint NOT NULL CHECK ("copticMonth" BETWEEN 1 AND 13),
  "copticDay" smallint NOT NULL CHECK ("copticDay" BETWEEN 1 AND 30),
  "titleAr" varchar(200) NOT NULL,
  "titleEn" varchar(200),
  "bodyAr" text NOT NULL,
  "bodyEn" text,
  "source" varchar(300),
  "status" varchar(20) NOT NULL DEFAULT 'draft'
    CHECK ("status" IN ('draft', 'approved', 'archived')),
  "createdBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approvedBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approvedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_synaxarium_entry_day"
  ON "synaxarium_entries" ("copticMonth", "copticDay", "titleAr");

CREATE INDEX IF NOT EXISTS "IDX_synaxarium_approved_day"
  ON "synaxarium_entries" ("copticMonth", "copticDay")
  WHERE "status" = 'approved';

CREATE TABLE IF NOT EXISTS "synaxarium_reviews" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "entryId" uuid NOT NULL REFERENCES "synaxarium_entries"("id") ON DELETE CASCADE,
  "action" varchar(20) NOT NULL
    CHECK ("action" IN ('created', 'updated', 'approved', 'archived')),
  "actorId" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "note" varchar(500),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_synaxarium_reviews_entry"
  ON "synaxarium_reviews" ("entryId", "createdAt" DESC);

INSERT INTO "tenant_migrations" ("name") VALUES ('018_branding_news_synaxarium')
ON CONFLICT ("name") DO NOTHING;
