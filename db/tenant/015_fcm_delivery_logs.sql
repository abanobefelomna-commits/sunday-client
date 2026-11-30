-- =============================================================================
-- Migration 015: FCM delivery logs (privacy-preserving)
-- Records aggregate push notification delivery outcomes per church without
-- storing raw device tokens, user emails, or personal child data.
-- Safe, additive, idempotent.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "fcm_delivery_logs" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "churchId" uuid NOT NULL,
  "scope" varchar(16) NOT NULL,
  "eventType" varchar(64) NOT NULL DEFAULT 'general',
  "status" varchar(16) NOT NULL,
  "targetCount" integer NOT NULL DEFAULT 0,
  "sentCount" integer NOT NULL DEFAULT 0,
  "failedCount" integer NOT NULL DEFAULT 0,
  "invalidatedCount" integer NOT NULL DEFAULT 0,
  "dedupeKey" varchar(200),
  "errorSummary" varchar(240),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CHK_fcm_delivery_logs_scope" CHECK ("scope" IN ('user', 'group', 'class', 'church')),
  CONSTRAINT "CHK_fcm_delivery_logs_status" CHECK ("status" IN ('sent', 'partial', 'failed', 'skipped'))
);

CREATE INDEX IF NOT EXISTS "IDX_fcm_delivery_logs_church_created"
  ON "fcm_delivery_logs" ("churchId", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "IDX_fcm_delivery_logs_status"
  ON "fcm_delivery_logs" ("status", "createdAt" DESC);

INSERT INTO "tenant_migrations" ("name") VALUES ('015_fcm_delivery_logs')
ON CONFLICT ("name") DO NOTHING;
