-- Class-leader registration is a request; approval is a separate, audited
-- church-management action. Existing class assignments are not modified.
CREATE TABLE IF NOT EXISTS "class_leadership_requests" (
  "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "userId" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "servantId" uuid NOT NULL REFERENCES "servants"("id") ON DELETE CASCADE,
  "classId" uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "status" varchar(20) NOT NULL DEFAULT 'pending'
    CHECK ("status" IN ('pending', 'approved', 'rejected')),
  "requestedAt" timestamptz NOT NULL DEFAULT now(),
  "reviewedAt" timestamptz,
  "reviewedBy" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decisionNote" varchar(500)
);

CREATE UNIQUE INDEX IF NOT EXISTS "UQ_class_leadership_requests_pending"
  ON "class_leadership_requests" ("userId", "classId")
  WHERE "status" = 'pending';

CREATE INDEX IF NOT EXISTS "IDX_class_leadership_requests_queue"
  ON "class_leadership_requests" ("status", "requestedAt" DESC);

INSERT INTO "tenant_migrations" ("name")
VALUES ('020_class_leader_approval')
ON CONFLICT ("name") DO NOTHING;
