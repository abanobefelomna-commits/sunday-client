/**
 * Small, dependency-free security helpers for server route handlers.
 *
 * `rateLimit` below is the in-memory fallback (per instance). Production
 * routes use `rateLimitDurable` from `rate-limit.ts`, which shares counters
 * through the platform DB and falls back to this limiter when the migration
 * has not been applied yet. See docs/internal/rate-limiting.md.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function rateLimit(key: string, limit: number, windowSeconds: number, now = Date.now()): RateLimitResult {
  if (buckets.size > MAX_BUCKETS) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
    if (buckets.size > MAX_BUCKETS) buckets.clear();
  }
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSeconds: 0 };
  }
  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds: 0,
  };
}

export function resetRateLimits(): void {
  buckets.clear();
}

const IP_VALUE_LIMIT = 120;

function firstHeaderValue(req: Request, name: string): string | null {
  const raw = req.headers.get(name);
  if (!raw) return null;
  const first = raw.split(',')[0]?.trim();
  return first ? first.slice(0, IP_VALUE_LIMIT) : null;
}

function lastHeaderValue(req: Request, name: string): string | null {
  const raw = req.headers.get(name);
  if (!raw) return null;
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const last = parts[parts.length - 1];
  return last ? last.slice(0, IP_VALUE_LIMIT) : null;
}

/**
 * Resolve the caller address behind Vercel / a trusted reverse proxy.
 *
 * `x-vercel-forwarded-for` is set by the edge network and is preferred.
 * `x-real-ip` is the single-hop fallback. For a generic `x-forwarded-for`
 * chain only the last hop is trusted: clients can prepend arbitrary values,
 * so taking the first element would let a caller choose their rate-limit key.
 */
export function getRequestIpOrNull(req: Request): string | null {
  return (
    firstHeaderValue(req, 'x-vercel-forwarded-for') ??
    firstHeaderValue(req, 'x-real-ip') ??
    lastHeaderValue(req, 'x-forwarded-for')
  );
}

export function getRequestIp(req: Request): string {
  return getRequestIpOrNull(req) ?? 'unknown';
}

/**
 * Decode a URL-encoded cookie/query value without throwing on malformed input.
 * A single corrupt cookie must never crash tenant resolution or logout.
 */
export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Same-origin check for state-changing cookie-authenticated endpoints. */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  const fetchSite = req.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (!origin) {
    // Browsers mark cross-site requests explicitly even when Origin is absent
    // (for example a form POST). Native clients omit both headers.
    return fetchSite !== 'cross-site';
  }
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function requireSameOrigin(req: Request): Response | null {
  if (isSameOrigin(req)) return null;
  return Response.json(
    { message: 'طلب غير موثوق', code: 'ORIGIN_MISMATCH', statusCode: 403 },
    { status: 403 },
  );
}

export function rateLimitedResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { message: 'محاولات كثيرة، حاول بعد قليل', code: 'RATE_LIMITED', statusCode: 429 },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds), 'Cache-Control': 'no-store' } },
  );
}

export function noStoreJson(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}
