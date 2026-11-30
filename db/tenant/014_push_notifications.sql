-- =============================================================================
-- Migration 014: push notifications (device tokens, delivery log, reminder settings)
-- Additive and idempotent. NOT executed by the implementation task; apply it
-- through the normal tenant migration pipeline only after explicit approval.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "push_device_tokens" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "churchId" uuid NOT NULL,
  "token" text NOT NULL,
  "platform" text NOT NULL DEFAULT 'web'
    CHECK ("platform" IN ('web', 'android', 'ios')),
  "deviceId" text,
  "enabled" boolean NOT NULL DEFAULT true,
  "invalidatedAt" timestamptz,
  "invalidReason" text,
  "lastSeenAt" timestamptz NOT NULL DEFAULT now(),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

-- A physical browser/device owns exactly one token. Re-registering the same
-- token must update its owner instead of creating a second row.
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_push_device_tokens_token"
  ON "push_device_tokens" ("token");

CREATE INDEX IF NOT EXISTS "IDX_push_device_tokens_active"
  ON "push_device_tokens" ("churchId", "userId")
  WHERE "enabled" = true AND "invalidatedAt" IS NULL;

CREATE TABLE IF NOT EXISTS "push_delivery_logs" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "churchId" uuid NOT NULL,
  "scope" text NOT NULL CHECK ("scope" IN ('user', 'news', 'weekly')),
  "status" text NOT NULL DEFAULT 'sending'
    CHECK ("status" IN ('sending', 'sent', 'partial', 'failed', 'skipped')),
  "dedupeKey" text,
  "targetCount" integer NOT NULL DEFAULT 0,
  "sentCount" integer NOT NULL DEFAULT 0,
  "failedCount" integer NOT NULL DEFAULT 0,
  "invalidatedCount" integer NOT NULL DEFAULT 0,
  "errorSummary" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

-- One claim per church + event. The partial unique index is what makes the
-- hourly weekly job idempotent and prevents duplicate announcement pushes.
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_push_delivery_logs_dedupe"
  ON "push_delivery_logs" ("churchId", "dedupeKey")
  WHERE "dedupeKey" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "IDX_push_delivery_logs_created"
  ON "push_delivery_logs" ("churchId", "createdAt" DESC);

CREATE TABLE IF NOT EXISTS "notification_settings" (
  "churchId" uuid PRIMARY KEY,
  "enabled" boolean NOT NULL DEFAULT true,
  "dayOfWeek" smallint NOT NULL DEFAULT 5 CHECK ("dayOfWeek" BETWEEN 0 AND 6),
  "hour" smallint NOT NULL DEFAULT 18 CHECK ("hour" BETWEEN 0 AND 23),
  "minute" smallint NOT NULL DEFAULT 0 CHECK ("minute" BETWEEN 0 AND 59),
  "timezone" text NOT NULL DEFAULT 'Africa/Cairo',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "notification_preferences"
  ADD COLUMN IF NOT EXISTS "pushEnabled" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "newsPublished" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "weeklyReminder" boolean NOT NULL DEFAULT true;

INSERT INTO "tenant_migrations" ("name") VALUES ('014_push_notifications')
ON CONFLICT ("name") DO NOTHING;
