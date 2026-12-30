import { createHash } from 'node:crypto';
import {
  compressImageBuffer,
  serveBinaryImage,
  sniffImageMime,
  UploadValidationError,
  type ImageCompressionPreset,
} from '../upload.ts';
import { isR2Configured } from './config.ts';
import { MediaStorageError } from './errors.ts';
import {
  assertKeyBelongsToChurch,
  formatR2Ref,
  parseR2Ref,
  sanitizeOriginalFilename,
  type MediaCategory,
} from './keys.ts';
import { recordMediaObject, softDeleteMediaObjectByKey } from './metadata.ts';
import {
  deleteMediaObject,
  getMediaObject,
  headMediaObject,
  sha256HexBuffer,
  uploadMediaObject,
} from './storage.ts';
import { extensionForMimeType } from './validation.ts';

function presetForCategory(category: MediaCategory): ImageCompressionPreset {
  if (category === 'avatars' || category === 'children') return 'avatar';
  if (category === 'news' || category === 'classes') return 'cover';
  return 'none';
}

async function readImageDimensions(
  buffer: Buffer,
): Promise<{ width: number | null; height: number | null }> {
  try {
    const mod = await import('sharp');
    const sharp = (mod.default ?? mod) as unknown as (
      input: Buffer,
    ) => { metadata: () => Promise<{ width?: number; height?: number }> };
    if (typeof sharp !== 'function') return { width: null, height: null };
    const meta = await sharp(buffer).metadata();
    return {
      width: typeof meta.width === 'number' && meta.width > 0 ? meta.width : null,
      height: typeof meta.height === 'number' && meta.height > 0 ? meta.height : null,
    };
  } catch {
    return { width: null, height: null };
  }
}

export interface StoredImageResult {
  /** Value to store in the legacy `avatar` / `image` column (`r2:...` or legacy `data:...`). */
  value: string;
  storageProvider: 'r2' | 'neon';
  storageKey: string | null;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  bytes: number;
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  originalFileName: string;
}

/**
 * Validate, sniff, compress, and store an uploaded image.
 *
 * - When Cloudflare R2 is configured, the compressed image is uploaded to R2
 *   under `uploads/{churchId}/{category}/{uuid}.{ext}`, metadata is recorded in
 *   `media_objects` (if migration 029 is applied), and `r2:<key>` is returned.
 *   If R2 is configured but unavailable, `MediaStorageError` (503) is thrown
 *   instead of silently writing large blobs back to PostgreSQL.
 * - When R2 is NOT configured yet, falls back to the legacy Base64 data URL so
 *   existing local/unconfigured environments keep working without disruption.
 */
export async function storeImageForTenant(input: {
  file: File;
  churchId: string;
  category: MediaCategory;
  entityType: string;
  entityId?: string | null;
  uploadedById?: string | null;
  maxBytes?: number;
}): Promise<StoredImageResult> {
  const { file } = input;
  if (!file || !(file instanceof File)) {
    throw new UploadValidationError('الملف مطلوب');
  }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
  const ext = file.name.split('.').pop()?.toLowerCase();
  const allowedExts = ['jpg', 'jpeg', 'png', 'webp'];

  if (!allowedTypes.includes(file.type) && (!ext || !allowedExts.includes(ext))) {
    throw new UploadValidationError('الصور المسموح بها: JPG, JPEG, PNG, WEBP فقط');
  }

  const maxBytes = input.maxBytes ?? 5 * 1024 * 1024;
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new UploadValidationError(`حجم الصورة يجب أن يكون أقل من ${maxMb} ميجا`);
  }

  const rawBuffer = Buffer.from(await file.arrayBuffer());
  const rawMime = sniffImageMime(rawBuffer);
  if (!rawMime) {
    throw new UploadValidationError('الملف ليس صورة صالحة (JPG أو PNG أو WEBP)');
  }

  const compressed = await compressImageBuffer(
    rawBuffer,
    rawMime,
    presetForCategory(input.category),
  );
  const sha256 = sha256HexBuffer(compressed.buffer);
  const safeOriginal = sanitizeOriginalFilename(file.name, 'image');
  const dims = await readImageDimensions(compressed.buffer);

  if (isR2Configured()) {
    const normalizedExt = extensionForMimeType(compressed.mime) ?? 'webp';
    const uploaded = await uploadMediaObject({
      churchId: input.churchId,
      category: input.category,
      body: compressed.buffer,
      contentType: compressed.mime,
      ext: normalizedExt,
      originalFileName: safeOriginal,
    });

    await recordMediaObject({
      churchId: input.churchId,
      objectKey: uploaded.key,
      category: input.category,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      originalFileName: safeOriginal,
      mimeType: compressed.mime,
      sizeBytes: compressed.buffer.length,
      width: dims.width,
      height: dims.height,
      sha256: uploaded.sha256,
      uploadedById: input.uploadedById ?? null,
    });

    return {
      value: formatR2Ref(uploaded.key),
      storageProvider: 'r2',
      storageKey: uploaded.key,
      mimeType: compressed.mime,
      bytes: compressed.buffer.length,
      size: file.size,
      width: dims.width,
      height: dims.height,
      sha256: uploaded.sha256,
      originalFileName: safeOriginal,
    };
  }

  const dataUrl = `data:${compressed.mime};base64,${compressed.buffer.toString('base64')}`;
  return {
    value: dataUrl,
    storageProvider: 'neon',
    storageKey: null,
    mimeType: compressed.mime,
    bytes: compressed.buffer.length,
    size: file.size,
    width: dims.width,
    height: dims.height,
    sha256,
    originalFileName: safeOriginal,
  };
}

/**
 * Serve an image stored in either Cloudflare R2 (`r2:...`) or legacy Neon Base64
 * (`data:image/...`) / external URL format with private HTTP caching, ETag, and
 * `304 Not Modified` support.
 *
 * Always verifies tenant ownership for R2 keys before reading from storage.
 */
const SAFE_IMAGE_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;

function normalizeSafeImageContentType(value: string | null | undefined): string | null {
  const normalized = (value ?? '').split(';')[0].trim().toLowerCase();
  if (normalized === 'image/jpg') return 'image/jpeg';
  return SAFE_IMAGE_CONTENT_TYPES.has(normalized) ? normalized : null;
}

function imageEtagFromSha256(sha256: string): string {
  return `"img-${sha256.toLowerCase().slice(0, 20)}"`;
}

function etagFromR2Etag(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^W\//i, '')
    .replace(/^"|"$/g, '')
    .replace(/[^A-Za-z0-9._-]/g, '');
  return cleaned ? `"r2-${cleaned}"` : null;
}

export async function serveTenantMediaImage(
  req: Request,
  raw: string | null | undefined,
  churchId: string,
  versionHint?: string | null,
): Promise<Response | null> {
  if (!raw || typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();

  if (!trimmed.startsWith('r2:')) {
    return serveBinaryImage(req, trimmed, versionHint);
  }

  const key = parseR2Ref(trimmed);
  if (!key) {
    throw new MediaStorageError('R2_KEY_INVALID', 'مرجع الصورة غير صالح', 400);
  }
  assertKeyBelongsToChurch(key, churchId);

  // HEAD first so conditional requests can be answered from object metadata
  // without downloading the full object bytes from R2.
  const head = await headMediaObject({ churchId, key });
  if (!head) return null;

  const ifNoneMatch = req.headers.get('if-none-match');
  const hasVersionParam = new URL(req.url).searchParams.has('v');
  const cacheControl = hasVersionParam
    ? 'private, max-age=86400, immutable'
    : 'private, max-age=3600, must-revalidate';
  const buildHeaders = (contentType: string, etag: string): Record<string, string> => ({
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Storage-Provider': 'r2',
    ...(versionHint ? { 'X-Media-Version': versionHint } : {}),
  });

  const safeHeadContentType = normalizeSafeImageContentType(head.contentType);
  const metadataSha = head.metadata?.sha256?.trim();
  const validMetadataSha =
    safeHeadContentType && typeof metadataSha === 'string' && SHA256_HEX_PATTERN.test(metadataSha)
      ? metadataSha.toLowerCase()
      : null;
  const metadataEtag = validMetadataSha ? imageEtagFromSha256(validMetadataSha) : null;
  const r2Etag = etagFromR2Etag(head.etag);
  const candidateEtag = metadataEtag ?? r2Etag;
  const matchesIfNoneMatch = (etag: string | null): boolean =>
    Boolean(
      etag &&
        ifNoneMatch &&
        ifNoneMatch.split(',').map((token) => token.trim()).includes(etag),
    );

  if (safeHeadContentType && candidateEtag && matchesIfNoneMatch(candidateEtag)) {
    return new Response(null, {
      status: 304,
      headers: buildHeaders(safeHeadContentType, candidateEtag),
    });
  }

  const object = await getMediaObject({ churchId, key });
  if (!object) return null;

  const sniffed = sniffImageMime(object.body);
  const safeContentType =
    sniffed ?? normalizeSafeImageContentType(object.contentType);
  if (!safeContentType) {
    return null;
  }

  const bodyEtag = `"img-${createHash('sha256').update(object.body).digest('hex').slice(0, 20)}"`;
  const etag = metadataEtag ?? r2Etag ?? bodyEtag;
  const headers = buildHeaders(safeContentType, etag);

  if (matchesIfNoneMatch(etag)) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(new Uint8Array(object.body), {
    status: 200,
    headers: {
      ...headers,
      'Content-Length': String(object.body.length),
    },
  });
}

/**
 * Best-effort cleanup of a replaced/deleted R2 object AFTER the database row
 * has been updated. Never throws so a transient storage cleanup failure cannot
 * break a successful user action.
 */
export async function deleteReplacedMediaRef(input: {
  churchId: string;
  previousRef: string | null | undefined;
  nextRef?: string | null;
  skipIf?: () => Promise<boolean>;
}): Promise<void> {
  if (!input.previousRef) return;
  if (input.previousRef === input.nextRef) return;
  const key = parseR2Ref(input.previousRef);
  if (!key) return;

  try {
    assertKeyBelongsToChurch(key, input.churchId);
    if (input.skipIf && (await input.skipIf())) return;
    await softDeleteMediaObjectByKey(input.churchId, key);
    if (isR2Configured()) {
      await deleteMediaObject({ churchId: input.churchId, key });
    }
  } catch (error) {
    console.warn(
      '[media-cleanup] Failed to remove replaced object:',
      error instanceof MediaStorageError ? error.code : error instanceof Error ? error.name : 'UnknownError',
    );
  }
}
