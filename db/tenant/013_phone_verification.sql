-- =============================================================================
-- Migration 013: Phone ownership verification
-- A verified phone proves control of the number only. It never replaces email
-- ownership, never creates a session and never changes the account's church.
-- The Firebase UID that proved the number is stored so one verified phone
-- credential cannot be replayed across local accounts.
-- Safe, additive, idempotent.
-- =============================================================================

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phoneVerified" boolean NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phoneVerifiedAt" timestamptz;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phoneFirebaseUid" varchar(128);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_phoneFirebaseUid"
  ON "users" ("phoneFirebaseUid") WHERE "phoneFirebaseUid" IS NOT NULL;

INSERT INTO "tenant_migrations" ("name") VALUES ('013_phone_verification')
ON CONFLICT ("name") DO NOTHING;
