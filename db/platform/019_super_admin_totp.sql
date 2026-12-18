-- =============================================================================
-- Migration 019: Super Admin TOTP replay protection
--
-- The TOTP shared secret stays in the `SUPER_ADMIN_TOTP_SECRET` environment
-- variable. Only the last accepted time step and activation timestamp are
-- stored so a captured code cannot be replayed inside its validity window.
--
-- Additive and idempotent. Safe to run more than once.
-- =============================================================================

ALTER TABLE "super_admin_credentials"
  ADD COLUMN IF NOT EXISTS "totpLastUsedStep" bigint;

ALTER TABLE "super_admin_credentials"
  ADD COLUMN IF NOT EXISTS "totpEnabledAt" timestamptz;
