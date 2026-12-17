import { rateLimitDurable, type DurableRateLimitResult } from './rate-limit.ts';
import { rateLimitedResponse } from './security.ts';

export const LOGIN_WINDOW_SECONDS = 15 * 60;
export const LOGIN_IP_LIMIT = 30;
export const LOGIN_IP_ACCOUNT_LIMIT = 10;
export const LOGIN_ACCOUNT_LIMIT = 15;
export const LOGIN_CHURCH_CODE_LIMIT = 10;

export type LoginThrottleOutcome =
  | { allowed: true; maxFailuresObserved: number }
  | { allowed: false; retryAfterSeconds: number; response: Response };

/**
 * Progressive delay (in ms) applied on failed login attempts so brute-force
 * attempts slow down without permanently locking out legitimate users.
 */
export function progressiveLoginDelayMs(attemptCount: number): number {
  if (!Number.isFinite(attemptCount) || attemptCount <= 2) return 0;
  if (attemptCount === 3) return 250;
  if (attemptCount === 4) return 500;
  if (attemptCount === 5) return 1000;
  return 1500;
}

export async function applyProgressiveLoginDelay(
  attemptCount: number,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<number> {
  const delayMs = progressiveLoginDelayMs(attemptCount);
  if (delayMs > 0) {
    await sleep(delayMs);
  }
  return delayMs;
}

function normalizeAccountKey(identifier: string): string {
  return identifier.trim().toLowerCase();
}

/**
 * Enforce temporary per-IP rate limits before parsing or resolving church codes.
 */
export async function checkLoginIpLimit(ip: string): Promise<LoginThrottleOutcome> {
  const ipResult = await rateLimitDurable(`login:ip:${ip}`, LOGIN_IP_LIMIT, LOGIN_WINDOW_SECONDS);
  if (!ipResult.allowed) {
    return {
      allowed: false,
      retryAfterSeconds: ipResult.retryAfterSeconds,
      response: rateLimitedResponse(ipResult.retryAfterSeconds),
    };
  }
  return {
    allowed: true,
    maxFailuresObserved: Math.max(0, LOGIN_IP_LIMIT - ipResult.remaining),
  };
}

/**
 * Enforce temporary IP+account, per-account (across IPs), and optional
 * church-code limits BEFORE `resolveJoinCode` or tenant lookup runs.
 * Uses fixed-window temporary throttling rather than permanent lockout so
 * attackers cannot lock another user out indefinitely.
 */
export async function checkLoginIdentityLimits(input: {
  ip: string;
  identifier: string;
  hasChurchCode: boolean;
  priorAttempts?: number;
}): Promise<LoginThrottleOutcome> {
  const accountKey = normalizeAccountKey(input.identifier);
  const checks: Array<{ limit: number; result: DurableRateLimitResult }> = [];

  const [ipAccount, accountOnly] = await Promise.all([
    rateLimitDurable(`login:${input.ip}:${accountKey}`, LOGIN_IP_ACCOUNT_LIMIT, LOGIN_WINDOW_SECONDS),
    rateLimitDurable(`login:acct:${accountKey}`, LOGIN_ACCOUNT_LIMIT, LOGIN_WINDOW_SECONDS),
  ]);
  checks.push(
    { limit: LOGIN_IP_ACCOUNT_LIMIT, result: ipAccount },
    { limit: LOGIN_ACCOUNT_LIMIT, result: accountOnly },
  );

  if (input.hasChurchCode) {
    const codeResult = await rateLimitDurable(
      `login:code:${input.ip}`,
      LOGIN_CHURCH_CODE_LIMIT,
      LOGIN_WINDOW_SECONDS,
    );
    checks.push({ limit: LOGIN_CHURCH_CODE_LIMIT, result: codeResult });
  }

  let blockedRetryAfter = 0;
  let maxUsed = input.priorAttempts ?? 0;

  for (const entry of checks) {
    const used = Math.max(0, entry.limit - entry.result.remaining);
    if (used > maxUsed) maxUsed = used;
    if (!entry.result.allowed && entry.result.retryAfterSeconds > blockedRetryAfter) {
      blockedRetryAfter = entry.result.retryAfterSeconds;
    }
  }

  if (blockedRetryAfter > 0) {
    return {
      allowed: false,
      retryAfterSeconds: blockedRetryAfter,
      response: rateLimitedResponse(blockedRetryAfter),
    };
  }

  return { allowed: true, maxFailuresObserved: maxUsed };
}
