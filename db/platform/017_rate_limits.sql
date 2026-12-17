-- =============================================================================
-- Migration 017: Durable shared rate-limit buckets (platform DB)
--
-- The in-memory limiter in src/server/security.ts is per serverless instance,
-- so login/password throttling is not shared across instances. This additive,
-- idempotent table stores fixed-window counters keyed by a SHA-256 hash of the
-- limiter key (never the raw IP, email, or phone).
--
-- The application falls back to the in-memory limiter when this table is
-- missing, so the code can ship before the migration is applied. No data is
-- deleted and the migration is safe to run more than once.
-- =============================================================================

CREATE TABLE IF NOT EXISTS "rate_limit_buckets" (
  "keyHash" varchar(64) PRIMARY KEY,
  "count" integer NOT NULL DEFAULT 0,
  "resetAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "IDX_rate_limit_buckets_resetAt"
  ON "rate_limit_buckets" ("resetAt");
