-- One outstanding short-lived recovery credential for the existing singleton.
CREATE TABLE IF NOT EXISTS "super_admin_recovery_tokens" (
  "credentialId" uuid PRIMARY KEY
    REFERENCES "super_admin_credentials"("id") ON DELETE CASCADE,
  "tokenHash" varchar(64) NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "expiresAt" timestamptz NOT NULL,
  "consumedAt" timestamptz
);

ALTER TABLE "super_admin_auth_attempts"
  DROP CONSTRAINT IF EXISTS "super_admin_auth_attempts_action_check";
ALTER TABLE "super_admin_auth_attempts"
  ADD CONSTRAINT "super_admin_auth_attempts_action_check"
  CHECK ("action" IN ('setup', 'login', 'recovery'));
