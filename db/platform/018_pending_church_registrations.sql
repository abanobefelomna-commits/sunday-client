-- =============================================================================
-- Migration 018: Pending church registrations for email verification
--
-- Public church registration must verify ownership of the administrator email
-- BEFORE consuming a church creation code, inserting a church/provisioning job,
-- or creating a tenant database. Only the SHA-256 hash of the single-use
-- verification token is stored.
--
-- Additive and idempotent. Safe to run more than once.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "pending_church_registrations" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "tokenHash" varchar(64) NOT NULL UNIQUE,
  "slug" varchar(63) NOT NULL,
  "churchName" varchar(200) NOT NULL,
  "normalizedName" varchar(200) NOT NULL,
  "legalName" varchar(240),
  "country" varchar(2),
  "city" varchar(120),
  "contactName" varchar(160) NOT NULL,
  "contactEmail" varchar(320),
  "contactPhone" varchar(40),
  "adminName" varchar(160) NOT NULL,
  "adminEmail" varchar(320) NOT NULL,
  "adminPhone" varchar(40) NOT NULL,
  "adminPasswordHash" text NOT NULL,
  "creationCodeId" uuid NOT NULL REFERENCES "church_creation_codes"("id") ON DELETE RESTRICT,
  "timezone" varchar(60) NOT NULL DEFAULT 'Africa/Cairo',
  "registrationIpHash" varchar(64),
  "termsAcceptedAt" timestamptz NOT NULL DEFAULT now(),
  "privacyAcceptedAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL,
  "verifiedAt" timestamptz,
  "consumedAt" timestamptz,
  "churchId" uuid REFERENCES "churches"("id") ON DELETE SET NULL,
  "jobId" uuid REFERENCES "provisioning_jobs"("id") ON DELETE SET NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_pending_church_reg_expires"
  ON "pending_church_registrations" ("expiresAt")
  WHERE "consumedAt" IS NULL;

CREATE INDEX IF NOT EXISTS "IDX_pending_church_reg_email"
  ON "pending_church_registrations" (lower("adminEmail"))
  WHERE "consumedAt" IS NULL;
