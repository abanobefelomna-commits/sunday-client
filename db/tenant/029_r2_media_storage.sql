-- =============================================================================
-- Migration 029: Cloudflare R2 media storage metadata
--
-- Strictly additive and idempotent:
--   - Does NOT modify or delete any existing Base64 image strings or bytea files.
--   - Adds `media_objects` to track R2 object metadata (key, MIME, size,
--     original filename, dimensions, checksum, tenant ownership, category).
--   - Adds nullable R2 columns on `class_library_files` and drops NOT NULL on
--     `content` so newly uploaded documents can live in R2 instead of Neon.
--
-- IMPORTANT: Run manually per church ONLY after a Neon backup/branch.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "media_objects" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "churchId" uuid NOT NULL REFERENCES "tenant_identity"("churchId") ON DELETE CASCADE,
  "provider" varchar(20) NOT NULL DEFAULT 'r2',
  "objectKey" varchar(480) NOT NULL,
  "category" varchar(30) NOT NULL,
  "entityType" varchar(40) NOT NULL,
  "entityId" uuid,
  "originalFileName" varchar(240),
  "mimeType" varchar(120) NOT NULL,
  "sizeBytes" integer NOT NULL CHECK ("sizeBytes" > 0),
  "width" integer CHECK ("width" IS NULL OR "width" > 0),
  "height" integer CHECK ("height" IS NULL OR "height" > 0),
  "sha256" varchar(64),
  "uploadedById" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "deletedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "media_objects_provider_check"
    CHECK ("provider" IN ('r2', 'neon')),
  CONSTRAINT "media_objects_category_check"
    CHECK ("category" IN ('avatars', 'children', 'classes', 'news', 'videos', 'documents', 'lessons')),
  CONSTRAINT "media_objects_object_key_unique"
    UNIQUE ("objectKey")
);

CREATE INDEX IF NOT EXISTS "IDX_media_objects_church_category"
  ON "media_objects" ("churchId", "category", "createdAt" DESC)
  WHERE "deletedAt" IS NULL;

CREATE INDEX IF NOT EXISTS "IDX_media_objects_entity"
  ON "media_objects" ("churchId", "entityType", "entityId")
  WHERE "deletedAt" IS NULL;

ALTER TABLE "class_library_files"
  ADD COLUMN IF NOT EXISTS "storageProvider" varchar(20),
  ADD COLUMN IF NOT EXISTS "storageKey" varchar(480),
  ADD COLUMN IF NOT EXISTS "sha256" varchar(64);

ALTER TABLE "class_library_files"
  ALTER COLUMN "content" DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "IDX_class_library_files_storage_key"
  ON "class_library_files" ("storageKey")
  WHERE "storageKey" IS NOT NULL;

INSERT INTO "tenant_migrations" ("name") VALUES ('029_r2_media_storage')
ON CONFLICT ("name") DO NOTHING;
