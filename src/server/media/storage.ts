import { createHash } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  assertServerRuntime,
  loadR2Config,
  MAX_SIGNED_URL_TTL_SECONDS,
  MIN_SIGNED_URL_TTL_SECONDS,
  type R2Config,
} from './config.ts';
import { MediaStorageError } from './errors.ts';
import {
  assertKeyBelongsToChurch,
  buildObjectKey,
  sanitizeOriginalFilename,
  type MediaCategory,
} from './keys.ts';

export interface R2StorageAdapter {
  bucketName: string;
  requestTimeoutMs: number;
  maxRetries: number;
  signedUrlTtlSeconds: number;
  send(command: unknown, abortSignal: AbortSignal): Promise<unknown>;
  sign(command: unknown, expiresInSeconds: number): Promise<string>;
}

let cachedClientKey: string | null = null;
let cachedClient: S3Client | null = null;
let adapterOverride: R2StorageAdapter | null = null;

/** Test helper: inject a mocked R2 adapter without needing real Cloudflare credentials. */
export function setR2AdapterForTests(adapter: R2StorageAdapter | null): void {
  adapterOverride = adapter;
}

/** Test helper: clear the singleton S3 client cache. */
export function resetR2ClientForTests(): void {
  cachedClient = null;
  cachedClientKey = null;
}

function getS3Client(config: R2Config): S3Client {
  const fingerprint = `${config.endpoint}|${config.region}|${config.bucketName}|${createHash('sha256').update(`${config.accessKeyId}:${config.secretAccessKey}`).digest('hex').slice(0, 16)}`;
  if (cachedClient && cachedClientKey === fingerprint) {
    return cachedClient;
  }
  cachedClient = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    // R2 does not require the AWS SDK's default flexible checksums. Without
    // these flags presigned PUT URLs include an empty-body CRC32 checksum
    // (`x-amz-checksum-crc32=AAAAAA==`) that does not match the browser body.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    // Retries are managed explicitly below with bounded backoff and per-attempt timeout.
    maxAttempts: 1,
  });
  cachedClientKey = fingerprint;
  return cachedClient;
}

function resolveAdapter(): R2StorageAdapter {
  assertServerRuntime();
  if (adapterOverride) return adapterOverride;
  const config = loadR2Config();
  const client = getS3Client(config);
  return {
    bucketName: config.bucketName,
    requestTimeoutMs: config.requestTimeoutMs,
    maxRetries: config.maxRetries,
    signedUrlTtlSeconds: config.signedUrlTtlSeconds,
    send: (command, abortSignal) =>
      client.send(command as Parameters<S3Client['send']>[0], { abortSignal }),
    sign: (command, expiresInSeconds) =>
      getSignedUrl(
        client,
        command as Parameters<typeof getSignedUrl>[1],
        { expiresIn: expiresInSeconds },
      ),
  };
}

function getHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const meta = (error as { $metadata?: { httpStatusCode?: unknown } }).$metadata;
  if (meta && typeof meta.httpStatusCode === 'number') return meta.httpStatusCode;
  return null;
}

function getErrorName(error: unknown): string {
  if (!error || typeof error !== 'object') return 'UnknownError';
  const name = (error as { name?: unknown }).name;
  const code = (error as { Code?: unknown; code?: unknown }).Code ?? (error as { code?: unknown }).code;
  if (typeof code === 'string' && code) return code;
  if (typeof name === 'string' && name) return name;
  return 'UnknownError';
}

export function isNotFoundS3Error(error: unknown): boolean {
  const status = getHttpStatus(error);
  const name = getErrorName(error);
  return status === 404 || name === 'NoSuchKey' || name === 'NotFound';
}

function isTimeoutError(error: unknown): boolean {
  const name = getErrorName(error);
  return name === 'AbortError' || name === 'TimeoutError' || name === 'ETIMEDOUT';
}

function isRetryableS3Error(error: unknown): boolean {
  if (isNotFoundS3Error(error)) return false;
  const status = getHttpStatus(error);
  if (status === 429 || (status !== null && status >= 500 && status < 600)) return true;
  const name = getErrorName(error);
  if (
    [
      'ECONNRESET',
      'ETIMEDOUT',
      'ENOTFOUND',
      'EAI_AGAIN',
      'EPIPE',
      'TimeoutError',
      'AbortError',
      'RequestTimeout',
      'SlowDown',
      'ServiceUnavailable',
      'InternalError',
    ].includes(name)
  ) {
    return true;
  }
  const msg = error instanceof Error ? error.message : '';
  return /fetch failed|network|socket hang up|timeout/i.test(msg);
}

async function runWithRetry<T>(
  adapter: R2StorageAdapter,
  operation: string,
  exec: (signal: AbortSignal) => Promise<T>,
  allowRetry = true,
): Promise<T> {
  const maxAttempts = allowRetry ? adapter.maxRetries + 1 : 1;
  let attempt = 0;

  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), adapter.requestTimeoutMs);
    try {
      return await exec(controller.signal);
    } catch (error) {
      if (error instanceof MediaStorageError) throw error;
      attempt += 1;
      if (attempt < maxAttempts && isRetryableS3Error(error)) {
        const delayMs = Math.min(2000, 150 * Math.pow(2, attempt - 1));
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      const errName = getErrorName(error);
      const status = getHttpStatus(error);
      console.warn(`[r2-storage] ${operation} failed (code=${errName}${status ? `, status=${status}` : ''})`);
      if (isTimeoutError(error)) {
        throw new MediaStorageError(
          'R2_TIMEOUT',
          'انتهت مهلة الاتصال بخدمة تخزين الوسائط',
          504,
        );
      }
      throw new MediaStorageError(
        operation === 'upload' ? 'R2_UPLOAD_FAILED' : 'R2_UNAVAILABLE',
        operation === 'upload'
          ? 'تعذّر رفع الملف إلى خدمة التخزين مؤقتًا'
          : 'خدمة تخزين الوسائط غير متاحة مؤقتًا',
        503,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

function clampTtl(requested: number | undefined, defaultTtl: number): number {
  const value = requested ?? defaultTtl;
  if (!Number.isFinite(value)) return defaultTtl;
  return Math.max(MIN_SIGNED_URL_TTL_SECONDS, Math.min(MAX_SIGNED_URL_TTL_SECONDS, Math.floor(value)));
}

function encodeContentDisposition(fileName: string, inline: boolean): string {
  const safe = sanitizeOriginalFilename(fileName);
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

async function readStreamToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  const maybeAwsBody = body as {
    transformToByteArray?: () => Promise<Uint8Array>;
  };
  if (typeof maybeAwsBody.transformToByteArray === 'function') {
    const bytes = await maybeAwsBody.transformToByteArray();
    return Buffer.from(bytes);
  }
  if (typeof body === 'object' && body !== null && Symbol.asyncIterator in body) {
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  throw new MediaStorageError('R2_UNAVAILABLE', 'تعذّرت قراءة بيانات الملف من التخزين', 503);
}

export function sha256HexBuffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export interface UploadMediaInput {
  churchId: string;
  category: MediaCategory;
  body: Buffer;
  contentType: string;
  ext: string;
  originalFileName?: string | null;
  objectId?: string;
  objectKey?: string;
  cacheControl?: string;
  metadata?: Record<string, string>;
}

export interface UploadMediaResult {
  key: string;
  sizeBytes: number;
  contentType: string;
  etag: string | null;
  sha256: string;
  originalFileName: string | null;
}

/**
 * Upload bytes to Cloudflare R2 under a validated tenant-scoped key.
 * Retries transient failures safely because PUT to the same object key is idempotent.
 */
export async function uploadMediaObject(input: UploadMediaInput): Promise<UploadMediaResult> {
  const key = input.objectKey
    ? input.objectKey
    : buildObjectKey({
        churchId: input.churchId,
        category: input.category,
        ext: input.ext,
        objectId: input.objectId,
      });
  assertKeyBelongsToChurch(key, input.churchId);

  const adapter = resolveAdapter();
  const sha256 = sha256HexBuffer(input.body);
  const safeOriginal = input.originalFileName
    ? sanitizeOriginalFilename(input.originalFileName)
    : null;

  const s3Metadata: Record<string, string> = {
    'church-id': input.churchId.toLowerCase(),
    'media-category': input.category,
    sha256,
  };
  if (input.metadata) {
    for (const [k, v] of Object.entries(input.metadata)) {
      const cleanKey = k.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
      const cleanVal = String(v).replace(/[^\x20-\x7e]/g, '').slice(0, 200);
      if (cleanKey && cleanVal) s3Metadata[cleanKey] = cleanVal;
    }
  }

  const command = new PutObjectCommand({
    Bucket: adapter.bucketName,
    Key: key,
    Body: input.body,
    ContentType: input.contentType,
    ContentLength: input.body.length,
    CacheControl: input.cacheControl ?? 'private, max-age=3600',
    Metadata: s3Metadata,
  });

  const output = (await runWithRetry(adapter, 'upload', (signal) => adapter.send(command, signal), true)) as {
    ETag?: string;
  };

  return {
    key,
    sizeBytes: input.body.length,
    contentType: input.contentType,
    etag: typeof output?.ETag === 'string' ? output.ETag : null,
    sha256,
    originalFileName: safeOriginal,
  };
}

export interface RetrievedMediaObject {
  key: string;
  body: Buffer;
  contentType: string;
  contentLength: number;
  etag: string | null;
  lastModified: Date | null;
}

/**
 * Retrieve a private object from R2 after verifying tenant ownership.
 * Returns `null` when the object does not exist (`404` / `NoSuchKey`).
 */
export async function getMediaObject(input: {
  churchId: string;
  key: string;
}): Promise<RetrievedMediaObject | null> {
  assertKeyBelongsToChurch(input.key, input.churchId);
  const adapter = resolveAdapter();

  const command = new GetObjectCommand({
    Bucket: adapter.bucketName,
    Key: input.key,
  });

  try {
    const output = (await runWithRetry(
      adapter,
      'get',
      async (signal) => {
        try {
          return await adapter.send(command, signal);
        } catch (err) {
          if (isNotFoundS3Error(err)) return null;
          throw err;
        }
      },
      true,
    )) as {
      Body?: unknown;
      ContentType?: string;
      ContentLength?: number;
      ETag?: string;
      LastModified?: Date;
    } | null;

    if (!output) return null;
    const body = await readStreamToBuffer(output.Body);
    return {
      key: input.key,
      body,
      contentType: output.ContentType || 'application/octet-stream',
      contentLength: typeof output.ContentLength === 'number' ? output.ContentLength : body.length,
      etag: typeof output.ETag === 'string' ? output.ETag : null,
      lastModified: output.LastModified instanceof Date ? output.LastModified : null,
    };
  } catch (error) {
    if (isNotFoundS3Error(error)) return null;
    throw error;
  }
}

export interface MediaHeadResult {
  key: string;
  contentType: string;
  contentLength: number;
  etag: string | null;
  lastModified: Date | null;
  metadata: Record<string, string>;
}

/** Check existence and metadata of an object without downloading its bytes. */
export async function headMediaObject(input: {
  churchId: string;
  key: string;
}): Promise<MediaHeadResult | null> {
  assertKeyBelongsToChurch(input.key, input.churchId);
  const adapter = resolveAdapter();
  const command = new HeadObjectCommand({
    Bucket: adapter.bucketName,
    Key: input.key,
  });

  const output = (await runWithRetry(
    adapter,
    'head',
    async (signal) => {
      try {
        return await adapter.send(command, signal);
      } catch (err) {
        if (isNotFoundS3Error(err)) return null;
        throw err;
      }
    },
    true,
  )) as {
    ContentType?: string;
    ContentLength?: number;
    ETag?: string;
    LastModified?: Date;
    Metadata?: Record<string, string>;
  } | null;

  if (!output) return null;
  return {
    key: input.key,
    contentType: output.ContentType || 'application/octet-stream',
    contentLength: typeof output.ContentLength === 'number' ? output.ContentLength : 0,
    etag: typeof output.ETag === 'string' ? output.ETag : null,
    lastModified: output.LastModified instanceof Date ? output.LastModified : null,
    metadata: output.Metadata ?? {},
  };
}

/**
 * Delete a tenant-owned object safely. Missing objects are treated as already
 * deleted so cleanup remains idempotent.
 */
export async function deleteMediaObject(input: {
  churchId: string;
  key: string;
}): Promise<{ deleted: boolean }> {
  assertKeyBelongsToChurch(input.key, input.churchId);
  const adapter = resolveAdapter();
  const command = new DeleteObjectCommand({
    Bucket: adapter.bucketName,
    Key: input.key,
  });

  await runWithRetry(
    adapter,
    'delete',
    async (signal) => {
      try {
        await adapter.send(command, signal);
      } catch (err) {
        if (isNotFoundS3Error(err)) return;
        throw err;
      }
    },
    true,
  );
  return { deleted: true };
}

/**
 * Generate a short-lived signed GET URL for private media delivery.
 * Always verifies tenant ownership before signing.
 */
export async function getSignedDownloadUrl(input: {
  churchId: string;
  key: string;
  expiresInSeconds?: number;
  fileName?: string | null;
  inline?: boolean;
  responseContentType?: string;
}): Promise<{ url: string; expiresInSeconds: number }> {
  assertKeyBelongsToChurch(input.key, input.churchId);
  const adapter = resolveAdapter();
  const expiresInSeconds = clampTtl(input.expiresInSeconds, adapter.signedUrlTtlSeconds);

  const command = new GetObjectCommand({
    Bucket: adapter.bucketName,
    Key: input.key,
    ResponseCacheControl: 'private, no-store',
    ...(input.responseContentType ? { ResponseContentType: input.responseContentType } : {}),
    ...(input.fileName
      ? { ResponseContentDisposition: encodeContentDisposition(input.fileName, Boolean(input.inline)) }
      : {}),
  });

  try {
    const url = await adapter.sign(command, expiresInSeconds);
    return { url, expiresInSeconds };
  } catch (error) {
    console.warn(`[r2-storage] sign-download failed (code=${getErrorName(error)})`);
    throw new MediaStorageError(
      'R2_UNAVAILABLE',
      'تعذّر إنشاء رابط التحميل المؤقت',
      503,
    );
  }
}

/**
 * Generate a short-lived signed PUT URL for direct-to-R2 uploads (videos and
 * large documents exceeding the serverless request body limit).
 */
export async function getSignedUploadUrl(input: {
  churchId: string;
  category: MediaCategory;
  contentType: string;
  ext: string;
  contentLength: number;
  expiresInSeconds?: number;
  objectId?: string;
}): Promise<{ url: string; key: string; expiresInSeconds: number }> {
  const key = buildObjectKey({
    churchId: input.churchId,
    category: input.category,
    ext: input.ext,
    objectId: input.objectId,
  });
  assertKeyBelongsToChurch(key, input.churchId);

  const adapter = resolveAdapter();
  const expiresInSeconds = clampTtl(input.expiresInSeconds, adapter.signedUrlTtlSeconds);

  // `CacheControl` is intentionally omitted from presigned PUT commands: the
  // browser is not required to send it, and only signed headers/query params
  // are cryptographically bound to the URL. Cache-control for browser uploads
  // is applied server-side when bytes are later served through app routes.
  const command = new PutObjectCommand({
    Bucket: adapter.bucketName,
    Key: key,
    ContentType: input.contentType,
    ContentLength: input.contentLength,
    Metadata: {
      'church-id': input.churchId.toLowerCase(),
      'media-category': input.category,
    },
  });

  try {
    const url = await adapter.sign(command, expiresInSeconds);
    return { url, key, expiresInSeconds };
  } catch (error) {
    console.warn(`[r2-storage] sign-upload failed (code=${getErrorName(error)})`);
    throw new MediaStorageError(
      'R2_UNAVAILABLE',
      'تعذّر إنشاء رابط الرفع المؤقت',
      503,
    );
  }
}
