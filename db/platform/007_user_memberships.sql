-- =============================================================================
-- Central platform user-to-church membership index
-- Enables automatic church resolution on login from Platform Database without
-- probing tenant databases. Additive and idempotent.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "user_memberships" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "churchId" uuid NOT NULL REFERENCES "churches"("id") ON DELETE CASCADE,
  "userId" uuid NOT NULL,
  "email" varchar(320) NOT NULL,
  "phone" varchar(40),
  "isActive" boolean NOT NULL DEFAULT true,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("churchId", "userId")
);

CREATE INDEX IF NOT EXISTS "IDX_user_memberships_email"
  ON "user_memberships" (lower("email"));

CREATE INDEX IF NOT EXISTS "IDX_user_memberships_phone"
  ON "user_memberships" ("phone")
  WHERE "phone" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "IDX_user_memberships_church"
  ON "user_memberships" ("churchId");
