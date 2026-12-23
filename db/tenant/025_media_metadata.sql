-- 025_media_metadata.sql
-- Adds lightweight metadata columns so list queries can expose cache-busted
-- avatar/image URLs and byte sizes without reading large base64 blobs.
--
-- IMPORTANT: Run manually by the owner AFTER taking a Neon backup/branch.
-- Idempotent: safe to re-run.

ALTER TABLE "servants"
  ADD COLUMN IF NOT EXISTS "avatarVersion" bigint,
  ADD COLUMN IF NOT EXISTS "avatarBytes" integer;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "avatarVersion" bigint,
  ADD COLUMN IF NOT EXISTS "avatarBytes" integer;

ALTER TABLE "children"
  ADD COLUMN IF NOT EXISTS "avatarVersion" bigint,
  ADD COLUMN IF NOT EXISTS "avatarBytes" integer;

ALTER TABLE "classes"
  ADD COLUMN IF NOT EXISTS "imageVersion" bigint,
  ADD COLUMN IF NOT EXISTS "imageBytes" integer;

ALTER TABLE "news"
  ADD COLUMN IF NOT EXISTS "imageVersion" bigint,
  ADD COLUMN IF NOT EXISTS "imageBytes" integer;

-- Backfill metadata for existing rows where missing.
UPDATE "servants"
SET "avatarVersion" = FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint,
    "avatarBytes" = CASE WHEN "avatar" LIKE 'data:%' THEN GREATEST(0, (LENGTH(SPLIT_PART("avatar", ',', 2)) * 3) / 4) ELSE NULL END
WHERE "avatar" IS NOT NULL AND "avatar" <> '' AND ("avatarVersion" IS NULL OR "avatarBytes" IS NULL);

UPDATE "users"
SET "avatarVersion" = FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint,
    "avatarBytes" = CASE WHEN "avatar" LIKE 'data:%' THEN GREATEST(0, (LENGTH(SPLIT_PART("avatar", ',', 2)) * 3) / 4) ELSE NULL END
WHERE "avatar" IS NOT NULL AND "avatar" <> '' AND ("avatarVersion" IS NULL OR "avatarBytes" IS NULL);

UPDATE "children"
SET "avatarVersion" = FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint,
    "avatarBytes" = CASE WHEN "avatar" LIKE 'data:%' THEN GREATEST(0, (LENGTH(SPLIT_PART("avatar", ',', 2)) * 3) / 4) ELSE NULL END
WHERE "avatar" IS NOT NULL AND "avatar" <> '' AND ("avatarVersion" IS NULL OR "avatarBytes" IS NULL);

UPDATE "classes"
SET "imageVersion" = FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint,
    "imageBytes" = CASE WHEN "image" LIKE 'data:%' THEN GREATEST(0, (LENGTH(SPLIT_PART("image", ',', 2)) * 3) / 4) ELSE NULL END
WHERE "image" IS NOT NULL AND "image" <> '' AND ("imageVersion" IS NULL OR "imageBytes" IS NULL);

UPDATE "news"
SET "imageVersion" = FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint,
    "imageBytes" = CASE WHEN "image" LIKE 'data:%' THEN GREATEST(0, (LENGTH(SPLIT_PART("image", ',', 2)) * 3) / 4) ELSE NULL END
WHERE "image" IS NOT NULL AND "image" <> '' AND ("imageVersion" IS NULL OR "imageBytes" IS NULL);

-- Record the migration like 018 and 022-024 do, so the tenant migration ledger
-- stays complete whether this file is applied manually or by provisioning.
INSERT INTO "tenant_migrations" ("name") VALUES ('025_media_metadata')
ON CONFLICT ("name") DO NOTHING;
