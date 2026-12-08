-- =============================================================================
-- Migration 009: Multiple administrators and priests per church invitation codes
--
-- Drops the single-active-code-per-purpose unique index so a church can have
-- multiple concurrent single-use 24-hour invitation codes for multiple
-- administrators and multiple priests, while preserving globally unique codes
-- and atomic single-use redemption guarantees.
-- Additive and idempotent. NOT executed automatically against Production.
-- =============================================================================

DROP INDEX IF EXISTS "UQ_church_codes_active_purpose";

CREATE INDEX IF NOT EXISTS "IDX_church_codes_active_purpose"
  ON "church_codes" ("churchId", "purpose")
  WHERE "revoked" = false;

-- Enforce default 24-hour expiration on any legacy active codes without expiry.
UPDATE "church_codes"
SET "expiresAt" = now() + interval '24 hours',
    "updatedAt" = now()
WHERE "expiresAt" IS NULL
  AND "revoked" = false;

INSERT INTO "platform_migrations" ("name") VALUES ('009_multi_role_codes')
ON CONFLICT ("name") DO NOTHING;
