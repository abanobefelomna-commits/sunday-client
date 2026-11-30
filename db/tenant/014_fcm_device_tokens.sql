-- =============================================================================
-- Migration 014: Firebase Cloud Messaging (FCM) device tokens & idempotency
-- Stores per-user push notification device tokens inside the tenant database
-- and records FCM dedupe keys so retries never duplicate push notifications.
-- Safe, additive, idempotent.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "device_tokens" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "churchId" uuid NOT NULL,
  "token" text NOT NULL,
  "deviceId" varchar(128),
  "platform" varchar(24) NOT NULL DEFAULT 'web',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "invalidatedAt" timestamptz,
  CONSTRAINT "CHK_device_tokens_platform" CHECK ("platform" IN ('web', 'android', 'ios'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_device_tokens_user_token"
  ON "device_tokens" ("userId", "token");

CREATE INDEX IF NOT EXISTS "IDX_device_tokens_active_user"
  ON "device_tokens" ("userId", "churchId")
  WHERE "invalidatedAt" IS NULL;

CREATE INDEX IF NOT EXISTS "IDX_device_tokens_active_church"
  ON "device_tokens" ("churchId")
  WHERE "invalidatedAt" IS NULL;

CREATE INDEX IF NOT EXISTS "IDX_device_tokens_invalidated"
  ON "device_tokens" ("invalidatedAt")
  WHERE "invalidatedAt" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "fcm_idempotency" (
  "dedupeKey" varchar(200) PRIMARY KEY,
  "churchId" uuid NOT NULL,
  "sentCount" integer NOT NULL DEFAULT 0,
  "failedCount" integer NOT NULL DEFAULT 0,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_fcm_idempotency_created"
  ON "fcm_idempotency" ("createdAt");

INSERT INTO "tenant_migrations" ("name") VALUES ('014_fcm_device_tokens')
ON CONFLICT ("name") DO NOTHING;
