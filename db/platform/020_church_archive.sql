-- =============================================================================
-- Migration 020: Recoverable church archive (soft delete)
--
-- "Deleting" a church from the Super Admin dashboard only moves it to the
-- existing `archived` status. Nothing is dropped: the church row, its tenant
-- connection reference, its codes and the tenant database stay intact so the
-- church can be restored. These columns record who archived it, when, why and
-- which status to return to.
--
-- Permanent deletion of a tenant database is NOT performed by this migration
-- or by the application. It needs a separate, documented backup and an
-- explicit approval.
--
-- Additive and idempotent. NOT executed by the implementation task; apply it
-- through the normal platform migration pipeline only after explicit approval.
-- =============================================================================

ALTER TABLE "churches"
  ADD COLUMN IF NOT EXISTS "archivedAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "archivedBy" varchar(120),
  ADD COLUMN IF NOT EXISTS "archiveReason" varchar(500),
  ADD COLUMN IF NOT EXISTS "statusBeforeArchive" varchar(20);

DO $$ BEGIN
  ALTER TABLE "churches"
    ADD CONSTRAINT "CHK_churches_status_before_archive"
    CHECK (
      "statusBeforeArchive" IS NULL
      OR "statusBeforeArchive" IN ('pending', 'provisioning', 'active', 'suspended', 'failed')
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS "IDX_churches_archived_at"
  ON "churches" ("archivedAt" DESC)
  WHERE "status" = 'archived';

INSERT INTO "platform_migrations" ("name")
VALUES ('020_church_archive')
ON CONFLICT ("name") DO NOTHING;
