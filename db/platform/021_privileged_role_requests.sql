-- =============================================================================
-- Migration 021: privileged role requests
--
-- A member who picks "administrator" or "priest" while registering (or joining
-- a service) is created as an ordinary servant and a request is recorded here.
-- The Super Admin approves or rejects it from the dashboard; approval is what
-- changes the member's role in the church database.
--
-- Only identifiers and display labels are stored. No password, code or token.
-- Additive and idempotent. Never applied automatically to production.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "privileged_role_requests" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "churchId" uuid NOT NULL REFERENCES "churches"("id") ON DELETE CASCADE,
  "tenantUserId" uuid NOT NULL,
  "applicantName" varchar(160) NOT NULL,
  "applicantEmail" varchar(254),
  "requestedRole" varchar(10) NOT NULL,
  "serviceKey" varchar(30),
  "status" varchar(10) NOT NULL DEFAULT 'pending',
  "decidedBy" varchar(80),
  "decidedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "CHK_privileged_role_requests_role"
    CHECK ("requestedRole" IN ('admin', 'priest')),
  CONSTRAINT "CHK_privileged_role_requests_status"
    CHECK ("status" IN ('pending', 'approved', 'rejected')),
  CONSTRAINT "CHK_privileged_role_requests_service"
    CHECK (
      ("requestedRole" = 'admin' AND "serviceKey" IN ('sunday_school', 'preparatory', 'secondary'))
      OR ("requestedRole" = 'priest' AND "serviceKey" IS NULL)
    )
);

-- One open request per member, role and service.
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_privileged_role_requests_open"
  ON "privileged_role_requests" ("churchId", "tenantUserId", "requestedRole", COALESCE("serviceKey", ''))
  WHERE "status" = 'pending';

CREATE INDEX IF NOT EXISTS "IDX_privileged_role_requests_queue"
  ON "privileged_role_requests" ("status", "createdAt" DESC);

INSERT INTO "platform_migrations" ("name")
VALUES ('021_privileged_role_requests')
ON CONFLICT ("name") DO NOTHING;
