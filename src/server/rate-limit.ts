/**
 * Durable, cross-instance fixed-window rate limiter.
 *
 * The platform Serverless Functions run on multiple instances, so an
 * in-memory Map cannot enforce the login/password throttles consistently.
 * This store keeps fixed-window counters in the central platform database
 * (`rate_limit_buckets`, migration 017) keyed by a SHA-256 hash of the caller
 * key so no IP address, email, or phone number is persisted in clear text.
 *
 * The migration is additive and may not be applied yet; any storage failure
 * (including the table not existing, code 42P01) falls back to the in-memory
 * limiter in `security.ts`, which preserves single-instance protection.
 */
import { platformQuery } from './platform/db.ts';
import { sha256Hex } from './platform/crypto.ts';
import { rateLimit, type RateLimitResult } from './security.ts';

export type RateLimitBackend = 'platform' | 'memory';

export interface DurableRateLimitResult extends RateLimitResult {
  backend: RateLimitBackend;
}

export type RateLimitQueryFn = <T = Record<string, unknown>>(
  sqlText: string,
  params?: unknown[],
) => Promise<T[]>;

let queryOverride: RateLimitQueryFn | null = null;

/**
 * Consume one unit from `key`. Never throws: falls back to memory on failure,
 * logging a warning every time it falls back so DB outages or missing
 * migrations are always visible in logs.
 */
export async function rateLimitDurable(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<DurableRateLimitResult> {
  try {
    const keyHash = sha256Hex(key);
    const runQuery = queryOverride ?? platformQuery;
    const rows = await runQuery<{ count: number; resetAt: string | Date }>(
      `INSERT INTO "rate_limit_buckets" ("keyHash", "count", "resetAt", "updatedAt")
       VALUES ($1, 1, now() + make_interval(secs => $2), now())
       ON CONFLICT ("keyHash") DO UPDATE SET
         "count" = CASE
           WHEN "rate_limit_buckets"."resetAt" <= now() THEN 1
           ELSE "rate_limit_buckets"."count" + 1
         END,
         "resetAt" = CASE
           WHEN "rate_limit_buckets"."resetAt" <= now() THEN EXCLUDED."resetAt"
           ELSE "rate_limit_buckets"."resetAt"
         END,
         "updatedAt" = now()
       RETURNING "count", "resetAt"`,
      [keyHash, Math.max(1, Math.floor(windowSeconds))],
    );
    const row = rows[0];
    if (!row) throw new Error('rate limit upsert returned no row');

    const count = Number(row.count);
    const resetAtMs = new Date(row.resetAt).getTime();
    const retryAfterSeconds = Number.isFinite(resetAtMs)
      ? Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000))
      : windowSeconds;

    if (Math.random() < 0.01) {
      // Opportunistic cleanup; failures are ignored.
      void runQuery(
        `DELETE FROM "rate_limit_buckets" WHERE "resetAt" < now() - interval '1 day'`,
      ).catch(() => undefined);
    }

    if (count > limit) {
      return { allowed: false, remaining: 0, retryAfterSeconds, backend: 'platform' };
    }
    return {
      allowed: true,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: 0,
      backend: 'platform',
    };
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : error instanceof Error
          ? error.name
          : '';
    console.warn(
      `[rate-limit] Durable limiter unavailable (${code || 'UNKNOWN'}); falling back to per-instance memory.`,
    );
    return { ...rateLimit(key, limit, windowSeconds), backend: 'memory' };
  }
}

/** Test helper: kept for compatibility; fallback warnings now log on every fallback. */
export function resetRateLimitFallbackWarning(): void {
  // No-op: every fallback emits a warning so missing migrations cannot go silent.
}

/** Test helper: override the platform DB query runner in unit tests. */
export function setRateLimitQueryForTests(fn: RateLimitQueryFn | null): void {
  queryOverride = fn;
}
