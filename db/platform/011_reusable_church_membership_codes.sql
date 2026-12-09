-- Shared join codes remain valid until expiry, revocation, or rotation.
-- Do not apply this migration automatically to production.
-- updatedAt changes only for rows whose finite limit is converted to unlimited;
-- the WHERE clause excludes rows already converted by a completed migration.
UPDATE "church_codes"
SET "maxUses" = NULL, "updatedAt" = now()
WHERE "purpose" = 'join'
  AND "maxUses" IS NOT NULL;

INSERT INTO "platform_migrations" ("name")
VALUES ('011_reusable_church_membership_codes')
ON CONFLICT ("name") DO NOTHING;
