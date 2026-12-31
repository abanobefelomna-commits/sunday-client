-- =============================================================================
-- Migration 030: news posts remember the service that published them
--
-- The unified Community Feed shows one list, and each post carries a small
-- badge with its source service. The source is stored once, on the post itself:
-- nothing is copied into other services and nothing is moved between them.
--
-- Safety rules (additive and idempotent):
--   * No post, comment, like or media row is deleted or rewritten except for
--     the new "serviceId" column.
--   * Every existing post is attached to Sunday school, which is where all
--     news was published before services existed. The application also treats
--     a missing "serviceId" as Sunday school, so legacy rows stay readable.
--   * Only the "serviceId" of posts that still have none is filled in.
--
-- Requires migration 023 (services). Nothing is compared by Arabic text.
-- =============================================================================

DO $$
BEGIN
  IF to_regclass('public.services') IS NULL THEN
    RAISE EXCEPTION 'Migration 030 requires migration 023 (services foundation) to be applied first';
  END IF;
END $$;

ALTER TABLE "news" ADD COLUMN IF NOT EXISTS "serviceId" uuid;

DO $$ BEGIN
  ALTER TABLE "news"
    ADD CONSTRAINT "FK_news_service"
    FOREIGN KEY ("serviceId") REFERENCES "services"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

UPDATE "news"
SET "serviceId" = (SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1)
WHERE "serviceId" IS NULL;

-- Feed order: newest first inside a service; id breaks ties deterministically.
CREATE INDEX IF NOT EXISTS "IDX_news_service_created"
  ON "news" ("serviceId", "createdAt" DESC, "id" DESC);

INSERT INTO "tenant_migrations" ("name") VALUES ('030_news_service')
ON CONFLICT ("name") DO NOTHING;
