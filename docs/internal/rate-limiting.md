# Durable rate limiting (decision)

## Problem

`rateLimit()` in `src/server/security.ts` keeps counters in a per-process
`Map`. Vercel Functions run on multiple instances, so a brute-force attempt
can hit a different instance for each request and bypass the limit — most
critically `login:${ip}:${identifier}` (10 attempts / 15 minutes) and the
password reset/change endpoints.

## Decision

- Add an additive, idempotent platform-DB table `rate_limit_buckets`
  (`db/platform/017_rate_limits.sql`). Keys are stored as a SHA-256 hash of the
  limiter key so raw IPs, emails, and phone numbers are never persisted.
- `rateLimitDurable(key, limit, windowSeconds)` in `src/server/rate-limit.ts`
  performs an atomic `INSERT ... ON CONFLICT DO UPDATE` fixed-window upsert and
  returns the same shape as the in-memory limiter.
- Every route above uses `rateLimitDurable(...)`.
- The migration is owned by the repository owner and is **not** applied
  automatically. Until it is applied, or if the platform DB is unavailable,
  `rateLimitDurable` logs a warning on every fallback and falls back to the existing in-memory
  limiter (`rateLimit`). This preserves single-instance protection and guarantees
  that shipping the code before the migration cannot break login.

## Rollout

1. Take a Neon backup of the platform database.
2. Run `npm run db:migrate:platform` (or apply `017_rate_limits.sql` manually).
3. Verify with `npm run db:verify:platform`.

No tenant database is touched and no existing table is modified.
