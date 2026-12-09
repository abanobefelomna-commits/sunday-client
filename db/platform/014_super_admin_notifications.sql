-- =============================================================================
-- Migration 014: In-app notifications for the Super Admin dashboard
--
-- Membership codes are generated inside a church tenant, but the Super Admin
-- must learn that a code exists without the code itself ever leaving the
-- authorized dashboard. Notifications therefore carry IDs and labels only.
--
-- Additive and idempotent. Never applied automatically to production.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "super_admin_notifications" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "type" varchar(40) NOT NULL,
  "title" varchar(200) NOT NULL,
  "body" text NOT NULL,
  "entityType" varchar(40),
  "entityId" varchar(80),
  "link" varchar(200),
  "dedupeKey" varchar(120) NOT NULL UNIQUE,
  "readAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_super_admin_notifications_unread"
  ON "super_admin_notifications" ("createdAt" DESC)
  WHERE "readAt" IS NULL;

INSERT INTO "platform_migrations" ("name")
VALUES ('014_super_admin_notifications')
ON CONFLICT ("name") DO NOTHING;
