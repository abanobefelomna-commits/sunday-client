-- Migration 010: allow churches to omit official contact email.
-- Existing contact values are preserved. Apply only through the platform
-- migration workflow; this file is not executed by the application task.

ALTER TABLE "churches"
  ALTER COLUMN "contactEmail" DROP NOT NULL;

INSERT INTO "platform_migrations" ("name") VALUES ('010_optional_church_contact_email')
ON CONFLICT ("name") DO NOTHING;
