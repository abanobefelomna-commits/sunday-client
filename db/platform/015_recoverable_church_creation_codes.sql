-- Keep the existing verification hash and add authenticated encrypted storage
-- so Super Admin can reveal new valid codes. Legacy rows remain NULL and must
-- be individually rotated before they become recoverable.
ALTER TABLE "church_creation_codes"
  ADD COLUMN IF NOT EXISTS "encryptedCode" text;

INSERT INTO "platform_migrations" ("name")
VALUES ('015_recoverable_church_creation_codes')
ON CONFLICT ("name") DO NOTHING;
