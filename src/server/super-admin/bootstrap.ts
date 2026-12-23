import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Bootstrap protection for the one-time Super Admin setup.
 *
 * Two server-only environment variables drive the initial setup:
 *
 * - `SUPER_ADMIN_BOOTSTRAP_SECRET` (required): a long random value that only
 *   the operator knows. Without it the setup endpoint is disabled, so nobody
 *   can claim the Super Admin account just because it does not exist yet.
 * - `SUPER_ADMIN_PASSWORD_HASH` (optional): an Argon2id hash of the Super Admin
 *   password, produced by `npm run super-admin:hash-password`. When present the
 *   plaintext password is never typed into the browser or handled by the app.
 *
 * This module has no database or framework imports so it can be unit tested.
 */

export const SUPER_ADMIN_BOOTSTRAP_SECRET_MIN_LENGTH = 32;
export const SUPER_ADMIN_BOOTSTRAP_SECRET_MAX_INPUT_LENGTH = 512;

// The `argon2` package writes the parameters as `m=...,p=...,t=...`, while the
// reference implementation writes `m=...,t=...,p=...`; accept any order.
const ARGON2ID_HASH_PATTERN =
  /^\$argon2id\$v=\d+\$(?:[mtp]=\d+,){2}[mtp]=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;

export function getSuperAdminBootstrapSecret(): string | null {
  const raw = process.env.SUPER_ADMIN_BOOTSTRAP_SECRET?.trim();
  if (!raw || raw.length < SUPER_ADMIN_BOOTSTRAP_SECRET_MIN_LENGTH) return null;
  return raw;
}

export type BootstrapSecretCheck = 'ok' | 'not_configured' | 'invalid';

/**
 * Compare the supplied secret with the configured one in constant time. Both
 * values are hashed first so the comparison length never depends on the input.
 */
export function checkSuperAdminBootstrapSecret(input: unknown): BootstrapSecretCheck {
  const expected = getSuperAdminBootstrapSecret();
  if (!expected) return 'not_configured';
  if (
    typeof input !== 'string' ||
    input.length === 0 ||
    input.length > SUPER_ADMIN_BOOTSTRAP_SECRET_MAX_INPUT_LENGTH
  ) {
    return 'invalid';
  }
  const expectedDigest = createHash('sha256').update(expected).digest();
  const inputDigest = createHash('sha256').update(input.trim()).digest();
  return timingSafeEqual(expectedDigest, inputDigest) ? 'ok' : 'invalid';
}

export type SeedPasswordHashState =
  | { state: 'absent' }
  | { state: 'invalid' }
  | { state: 'valid'; hash: string };

/**
 * Read `SUPER_ADMIN_PASSWORD_HASH`. The value may be the raw `$argon2id$...`
 * string or `b64:<base64 of that string>`. The base64 form is the one the helper
 * script prints, because `$` characters are expanded by Next.js `.env` loading.
 */
export function readSuperAdminSeedPasswordHash(): SeedPasswordHashState {
  const raw = process.env.SUPER_ADMIN_PASSWORD_HASH?.trim();
  if (!raw) return { state: 'absent' };

  let candidate = raw;
  if (raw.startsWith('b64:')) {
    candidate = Buffer.from(raw.slice(4), 'base64').toString('utf8').trim();
  }

  if (candidate.length > 512 || !ARGON2ID_HASH_PATTERN.test(candidate)) {
    return { state: 'invalid' };
  }
  return { state: 'valid', hash: candidate };
}
