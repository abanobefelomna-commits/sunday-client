-- =============================================================================
-- Migration 026: every church always has all three services
--
-- Sunday school, preparatory and secondary are prepared for every church and
-- are no longer switched on or off from the Super Admin dashboard.
--
-- Safety rules (this file is additive and idempotent):
--   * No user, password, class, child, attendance or follow-up row is changed
--     or deleted.
--   * Nobody is moved to preparatory or secondary. Only the three service rows
--     are completed and activated.
--   * Turning the services on makes service scoping apply to the whole church,
--     so every account that has no membership yet is first given an active
--     Sunday-school membership with the role it already holds. Pending and
--     rejected memberships are never overwritten or approved here.
--   * Roles are resolved from the ASCII role codes of migration 002
--     (ADMIN / PRIEST / CLASS_LEADER) and from users.role. No Arabic text is
--     compared in this file.
--   * Priests are not given memberships: a priest keeps access to all three
--     services through the priest role itself.
--
-- Requires migration 023 (services, user_service_memberships, classes.serviceId).
-- =============================================================================

DO $$
BEGIN
  IF to_regclass('public.services') IS NULL
     OR to_regclass('public.user_service_memberships') IS NULL THEN
    RAISE EXCEPTION 'Migration 026 requires migration 023 (services foundation) to be applied first';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. The three service rows. Existing rows are left untouched here; their
--    active flag is set in step 4, after memberships are backfilled.
-- ---------------------------------------------------------------------------
INSERT INTO "services" ("id", "key", "name", "isActive", "sortOrder")
VALUES
  (uuid_generate_v4(), 'sunday_school', 'Sunday School', true, 1),
  (uuid_generate_v4(), 'preparatory', 'Preparatory', true, 2),
  (uuid_generate_v4(), 'secondary', 'Secondary', true, 3)
ON CONFLICT ("key") DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Any class that still has no service belongs to Sunday school.
-- ---------------------------------------------------------------------------
UPDATE "classes"
SET "serviceId" = (SELECT "id" FROM "services" WHERE "key" = 'sunday_school')
WHERE "serviceId" IS NULL;

-- ---------------------------------------------------------------------------
-- 3. Backfill Sunday-school memberships for accounts that have none at all.
-- ---------------------------------------------------------------------------
INSERT INTO "user_service_memberships" ("userId", "serviceId", "role", "status", "decidedAt")
SELECT u."id",
       s."id",
       CASE
         WHEN u."role"::text = 'admin'
           OR EXISTS (
             SELECT 1
             FROM "user_roles" ur
             JOIN "roles" r ON r."id" = ur."roleId"
             WHERE ur."userId" = u."id" AND r."code" = 'ADMIN'
           ) THEN 'admin'
         WHEN EXISTS (
             SELECT 1
             FROM "servants" sv
             JOIN "classes" c ON c."leadServantId" = sv."id"
             WHERE sv."userId" = u."id"
           )
           OR EXISTS (
             SELECT 1
             FROM "user_roles" ur
             JOIN "roles" r ON r."id" = ur."roleId"
             WHERE ur."userId" = u."id" AND r."code" = 'CLASS_LEADER'
           ) THEN 'class_leader'
         ELSE 'servant'
       END,
       'active',
       now()
FROM "users" u
CROSS JOIN "services" s
WHERE s."key" = 'sunday_school'
  AND u."role"::text <> 'priest'
  AND NOT EXISTS (
    SELECT 1
    FROM "user_roles" ur
    JOIN "roles" r ON r."id" = ur."roleId"
    WHERE ur."userId" = u."id" AND r."code" = 'PRIEST'
  )
  AND NOT EXISTS (
    SELECT 1 FROM "user_service_memberships" m WHERE m."userId" = u."id"
  )
ON CONFLICT ("userId", "serviceId") DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Activate every service.
-- ---------------------------------------------------------------------------
UPDATE "services" SET "isActive" = true WHERE "isActive" = false;

INSERT INTO "tenant_migrations" ("name") VALUES ('026_services_always_active')
ON CONFLICT ("name") DO NOTHING;
