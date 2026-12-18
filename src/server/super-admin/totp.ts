import { createHmac, timingSafeEqual } from 'node:crypto';
import { isProduction } from '../platform/config.ts';

/**
 * RFC 6238 TOTP (HMAC-SHA1, 30-second steps, 6 digits) used as a second factor
 * for the Super Admin control plane. The shared secret comes from the
 * `SUPER_ADMIN_TOTP_SECRET` environment variable (base32) and is mandatory in
 * production; the database stores only replay protection markers.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function getSuperAdminTotpSecret(): string | null {
  const raw = process.env.SUPER_ADMIN_TOTP_SECRET?.trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[\s-]+/g, '').toUpperCase();
  return cleaned || null;
}

/**
 * Whether the login route must demand a TOTP code. In production this is
 * always true: when the secret is missing the route fails closed with 503.
 */
export function isSuperAdminTotpRequired(): boolean {
  return Boolean(getSuperAdminTotpSecret()) || isProduction();
}

export function isSuperAdminTotpConfigured(): boolean {
  return getSuperAdminTotpSecret() !== null;
}

export function decodeBase32(input: string): Buffer | null {
  const cleaned = input.toUpperCase().replace(/[\s=-]+/g, '');
  if (!cleaned) return null;
  let bits = 0;
  let value = 0;
  const output: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(output);
}

export function totpStepForTime(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

export function generateTotpCode(secret: Buffer, step: number, digits = TOTP_DIGITS): string {
  const counter = Buffer.alloc(8);
  const high = Math.floor(step / 0x100000000);
  const low = step >>> 0;
  counter.writeUInt32BE(high >>> 0, 0);
  counter.writeUInt32BE(low, 4);
  const hmac = createHmac('sha1', secret).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

export type TotpVerifyResult = { ok: true; step: number } | { ok: false };

export function verifyTotpCode(input: {
  secret: string;
  code: unknown;
  nowMs?: number;
  window?: number;
}): TotpVerifyResult {
  if (typeof input.code !== 'string') return { ok: false };
  const code = input.code.replace(/\s+/g, '');
  if (!new RegExp(`^\\d{${TOTP_DIGITS}}$`).test(code)) return { ok: false };

  const secret = decodeBase32(input.secret);
  if (!secret || secret.length < 10) return { ok: false };

  const window = Math.max(0, Math.min(2, Math.floor(input.window ?? 1)));
  const currentStep = totpStepForTime(input.nowMs ?? Date.now());
  const provided = Buffer.from(code);

  // Always evaluate the full window so timing does not reveal which step matched.
  let matchedStep = -1;
  for (let delta = -window; delta <= window; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = Buffer.from(generateTotpCode(secret, step));
    if (expected.length === provided.length && timingSafeEqual(expected, provided) && matchedStep < 0) {
      matchedStep = step;
    }
  }

  return matchedStep >= 0 ? { ok: true, step: matchedStep } : { ok: false };
}
