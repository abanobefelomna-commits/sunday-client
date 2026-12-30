import { MediaStorageError } from './errors.ts';

export const R2_REQUIRED_ENV_VARS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
] as const;

export const R2_OPTIONAL_ENV_VARS = [
  'R2_ENDPOINT',
  'R2_REGION',
  'R2_SIGNED_URL_TTL_SECONDS',
  'R2_REQUEST_TIMEOUT_MS',
  'R2_MAX_RETRIES',
] as const;

export const DEFAULT_SIGNED_URL_TTL_SECONDS = 300;
export const MIN_SIGNED_URL_TTL_SECONDS = 60;
export const MAX_SIGNED_URL_TTL_SECONDS = 3600;

export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const MIN_REQUEST_TIMEOUT_MS = 2_000;
export const MAX_REQUEST_TIMEOUT_MS = 60_000;

export const DEFAULT_MAX_RETRIES = 2;
export const MAX_ALLOWED_RETRIES = 5;

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint: string;
  region: string;
  signedUrlTtlSeconds: number;
  requestTimeoutMs: number;
  maxRetries: number;
}

export interface R2ConfigStatus {
  configured: boolean;
  missing: string[];
  hasExplicitEndpoint: boolean;
  bucketNameSet: boolean;
  signedUrlTtlSeconds: number;
}

export function assertServerRuntime(): void {
  if (typeof window !== 'undefined') {
    throw new MediaStorageError(
      'R2_CLIENT_BUNDLE_FORBIDDEN',
      'R2 storage operations are strictly server-only.',
      500,
    );
  }
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw || !raw.trim()) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function readEnv(name: string): string {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function validateEndpoint(endpoint: string): string {
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new MediaStorageError(
      'R2_INVALID_CONFIG',
      'إعداد عنوان تخزين الوسائط غير صالح',
      503,
    );
  }
  const allowInsecureLocal =
    process.env.NODE_ENV !== 'production' &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

  if (parsed.protocol !== 'https:' && !allowInsecureLocal) {
    throw new MediaStorageError(
      'R2_INVALID_CONFIG',
      'عنوان تخزين الوسائط يجب أن يستخدم HTTPS',
      503,
    );
  }
  if (parsed.username || parsed.password) {
    throw new MediaStorageError(
      'R2_INVALID_CONFIG',
      'عنوان تخزين الوسائط لا يقبل بيانات دخول مضمّنة',
      503,
    );
  }
  return parsed.origin;
}

function validateAccountId(accountId: string): boolean {
  return /^[a-f0-9]{16,64}$/i.test(accountId) || /^[a-z0-9-]{8,64}$/i.test(accountId);
}

function validateBucketName(bucketName: string): boolean {
  return /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucketName);
}

/**
 * Inspect whether Cloudflare R2 runtime credentials are present without ever
 * returning or logging any secret value.
 */
export function getR2ConfigStatus(): R2ConfigStatus {
  const missing: string[] = [];
  for (const name of R2_REQUIRED_ENV_VARS) {
    if (!readEnv(name)) missing.push(name);
  }
  return {
    configured: missing.length === 0,
    missing,
    hasExplicitEndpoint: Boolean(readEnv('R2_ENDPOINT')),
    bucketNameSet: Boolean(readEnv('R2_BUCKET_NAME')),
    signedUrlTtlSeconds: clampInt(
      readEnv('R2_SIGNED_URL_TTL_SECONDS'),
      DEFAULT_SIGNED_URL_TTL_SECONDS,
      MIN_SIGNED_URL_TTL_SECONDS,
      MAX_SIGNED_URL_TTL_SECONDS,
    ),
  };
}

export function isR2Configured(): boolean {
  if (typeof window !== 'undefined') return false;
  return getR2ConfigStatus().configured;
}

/**
 * Load and validate the full R2 configuration from server environment variables.
 * Throws `MediaStorageError` (`R2_NOT_CONFIGURED` or `R2_INVALID_CONFIG`) when
 * unavailable or malformed. Never includes secrets in error messages.
 */
export function loadR2Config(): R2Config {
  assertServerRuntime();

  const status = getR2ConfigStatus();
  if (!status.configured) {
    throw new MediaStorageError(
      'R2_NOT_CONFIGURED',
      'خدمة تخزين الوسائط (R2) غير مهيأة حاليًا',
      503,
    );
  }

  const accountId = readEnv('R2_ACCOUNT_ID');
  const accessKeyId = readEnv('R2_ACCESS_KEY_ID');
  const secretAccessKey = readEnv('R2_SECRET_ACCESS_KEY');
  const bucketName = readEnv('R2_BUCKET_NAME');
  const explicitEndpoint = readEnv('R2_ENDPOINT');
  const region = readEnv('R2_REGION') || 'auto';

  if (!validateAccountId(accountId)) {
    throw new MediaStorageError(
      'R2_INVALID_CONFIG',
      'معرّف حساب تخزين الوسائط غير صالح',
      503,
    );
  }
  if (!validateBucketName(bucketName)) {
    throw new MediaStorageError(
      'R2_INVALID_CONFIG',
      'اسم حاوية تخزين الوسائط غير صالح',
      503,
    );
  }

  const rawEndpoint = explicitEndpoint || `https://${accountId}.r2.cloudflarestorage.com`;
  const endpoint = validateEndpoint(rawEndpoint);

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint,
    region,
    signedUrlTtlSeconds: status.signedUrlTtlSeconds,
    requestTimeoutMs: clampInt(
      readEnv('R2_REQUEST_TIMEOUT_MS'),
      DEFAULT_REQUEST_TIMEOUT_MS,
      MIN_REQUEST_TIMEOUT_MS,
      MAX_REQUEST_TIMEOUT_MS,
    ),
    maxRetries: clampInt(
      readEnv('R2_MAX_RETRIES'),
      DEFAULT_MAX_RETRIES,
      0,
      MAX_ALLOWED_RETRIES,
    ),
  };
}
