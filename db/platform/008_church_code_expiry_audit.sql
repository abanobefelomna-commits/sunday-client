-- =============================================================================
-- Migration 008: Church code expiry, usage limits, and redemption audit
--
-- Additive and idempotent. NOT executed by the implementation task; apply it
-- through the normal platform migration pipeline only after explicit approval.
--
-- Join codes may be shared (maxUses NULL = unlimited until expiry/revocation).
-- Role codes are single-use by policy; existing rows are backfilled to 1.
-- =============================================================================

ALTER TABLE "church_codes"
  ADD COLUMN IF NOT EXISTS "maxUses" integer,
  ADD COLUMN IF NOT EXISTS "usedCount" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "lastUsedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "revokedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "createdBy" varchar(120);

DO $$ BEGIN
  ALTER TABLE "church_codes" ADD CONSTRAINT "CHK_church_codes_usage"
    CHECK (
      ("maxUses" IS NULL OR "maxUses" > 0)
      AND "usedCount" >= 0
      AND ("maxUses" IS NULL OR "usedCount" <= "maxUses")
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

UPDATE "church_codes"
SET "maxUses" = 1
WHERE "purpose" IN ('admin', 'priest') AND "maxUses" IS NULL;

UPDATE "church_codes"
SET "maxUses" = 100
WHERE "purpose" = 'join' AND "maxUses" IS NULL;

-- Legacy codes did not have a required expiry. Give them a short grace period
-- after this reviewed migration is applied so administrators can rotate them.
UPDATE "church_codes"
SET "expiresAt" = now() + interval '24 hours'
WHERE "expiresAt" IS NULL AND "revoked" = false;

UPDATE "church_codes"
SET "usedCount" = 1, "lastUsedAt" = COALESCE("updatedAt", "createdAt"), "revokedAt" = COALESCE("revokedAt", "updatedAt")
WHERE "purpose" IN ('admin', 'priest') AND "revoked" = true AND "usedCount" = 0;

CREATE INDEX IF NOT EXISTS "IDX_church_codes_expiry"
  ON "church_codes" ("expiresAt")
  WHERE "revoked" = false;

-- Redemption audit. Stores only hashes of the actor's identifiers; the raw
-- code is never written here.
CREATE TABLE IF NOT EXISTS "church_code_redemptions" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "codeId" uuid NOT NULL REFERENCES "church_codes"("id") ON DELETE CASCADE,
  "churchId" uuid NOT NULL REFERENCES "churches"("id") ON DELETE CASCADE,
  "purpose" varchar(20) NOT NULL,
  "actorEmailHash" varchar(64),
  "ipHash" varchar(64),
  "outcome" varchar(20) NOT NULL DEFAULT 'accepted'
    CHECK ("outcome" IN ('accepted', 'rejected')),
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_church_code_redemptions_church"
  ON "church_code_redemptions" ("churchId", "createdAt" DESC);

CREATE INDEX IF NOT EXISTS "IDX_church_code_redemptions_code"
  ON "church_code_redemptions" ("codeId", "createdAt" DESC);

INSERT INTO "platform_migrations" ("name") VALUES ('008_church_code_expiry_audit')
ON CONFLICT ("name") DO NOTHING;
