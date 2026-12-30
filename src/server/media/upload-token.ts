import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  assertKeyBelongsToChurch,
  isValidMediaCategory,
  parseObjectKey,
  type MediaCategory,
} from './keys.ts';

export interface UploadFinalizeTokenPayload {
  version: 1;
  churchId: string;
  category: MediaCategory;
  key: string;
  userId: string;
  sizeBytes: number;
  contentType: string;
  originalFileName: string;
  classId: string | null;
  sha256: string | null;
  issuedAt: number;
  expiresAt: number;
}

function encodeBase64Url(value: Buffer | string): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function signPayload(encodedPayload: string, secret: string): string {
  return encodeBase64Url(createHmac('sha256', secret).update(encodedPayload).digest());
}

/**
 * Create a short-lived, tamper-evident upload finalization token. The token
 * binds the verified tenant, user, category, object key, expected byte size,
 * content type, optional SHA-256, and class scope to a direct-to-R2 upload.
 *
 * It is signed with the existing server-only R2 secret so no new environment
 * variable is introduced.
 */
export function createUploadToken(input: {
  churchId: string;
  category: MediaCategory;
  key: string;
  userId: string;
  sizeBytes: number;
  contentType: string;
  originalFileName: string;
  classId?: string | null;
  sha256?: string | null;
  ttlSeconds: number;
  nowSeconds?: number;
}): string {
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const payload: UploadFinalizeTokenPayload = {
    version: 1,
    churchId: input.churchId.toLowerCase(),
    category: input.category,
    key: input.key,
    userId: input.userId,
    sizeBytes: input.sizeBytes,
    contentType: input.contentType,
    originalFileName: input.originalFileName,
    classId: input.classId ?? null,
    sha256: input.sha256 ? input.sha256.toLowerCase() : null,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + Math.max(1, Math.floor(input.ttlSeconds)),
  };
  const encodedPayload = encodeBase64Url(JSON.stringify(payload));
  const secret = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  if (!secret) {
    throw new Error('R2_SECRET_ACCESS_KEY is required to sign upload tokens.');
  }
  const signature = signPayload(encodedPayload, secret);
  return `v1.${encodedPayload}.${signature}`;
}

const SHA256_RE = /^[0-9a-f]{64}$/i;

function isValidPayload(value: unknown): value is UploadFinalizeTokenPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const payload = value as Record<string, unknown>;
  return (
    payload.version === 1 &&
    typeof payload.churchId === 'string' &&
    payload.churchId.length > 0 &&
    typeof payload.category === 'string' &&
    isValidMediaCategory(payload.category) &&
    typeof payload.key === 'string' &&
    typeof payload.userId === 'string' &&
    payload.userId.length > 0 &&
    typeof payload.sizeBytes === 'number' &&
    Number.isInteger(payload.sizeBytes) &&
    payload.sizeBytes > 0 &&
    typeof payload.contentType === 'string' &&
    payload.contentType.length > 0 &&
    typeof payload.originalFileName === 'string' &&
    (payload.classId === null || typeof payload.classId === 'string') &&
    (payload.sha256 === null ||
      (typeof payload.sha256 === 'string' && SHA256_RE.test(payload.sha256))) &&
    typeof payload.issuedAt === 'number' &&
    Number.isFinite(payload.issuedAt) &&
    typeof payload.expiresAt === 'number' &&
    Number.isFinite(payload.expiresAt)
  );
}

/**
 * Verify token signature, expiry, and structural/key binding. Returns null for
 * any invalid, expired, or malformed token (fail closed).
 */
export function verifyUploadToken(
  token: unknown,
  options?: { nowSeconds?: number; secret?: string },
): UploadFinalizeTokenPayload | null {
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) return null;

  const secret = (options?.secret ?? process.env.R2_SECRET_ACCESS_KEY ?? '').trim();
  if (!secret) return null;

  const expectedSignature = signPayload(encodedPayload, secret);
  const providedBuffer = Buffer.from(providedSignature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (providedBuffer.length !== expectedBuffer.length) return null;
  if (!timingSafeEqual(providedBuffer, expectedBuffer)) return null;

  let decoded: unknown;
  try {
    const json = Buffer.from(encodedPayload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(
      'utf8',
    );
    decoded = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isValidPayload(decoded)) return null;

  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (decoded.expiresAt <= nowSeconds) return null;
  if (decoded.issuedAt > nowSeconds + 60) return null;

  try {
    assertKeyBelongsToChurch(decoded.key, decoded.churchId);
  } catch {
    return null;
  }
  const parsed = parseObjectKey(decoded.key);
  if (!parsed || parsed.category !== decoded.category) return null;

  return {
    ...decoded,
    churchId: decoded.churchId.toLowerCase(),
  };
}
