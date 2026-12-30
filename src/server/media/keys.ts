import { randomUUID } from 'node:crypto';
import { MediaStorageError } from './errors.ts';

export const MEDIA_CATEGORIES = [
  'avatars',
  'children',
  'classes',
  'news',
  'videos',
  'documents',
  'lessons',
] as const;

export type MediaCategory = (typeof MEDIA_CATEGORIES)[number];

const MEDIA_CATEGORY_SET = new Set<string>(MEDIA_CATEGORIES);

/** Prefix stored in legacy varchar(500) media columns to denote an R2 object key. */
export const R2_REF_PREFIX = 'r2:';

/** Max raw object key length (keeps `r2:<key>` well within `varchar(500)`). */
export const R2_KEY_MAX_LENGTH = 480;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const SAFE_EXT_PATTERN = /^[a-z0-9]{1,10}$/;

export function isValidMediaCategory(value: unknown): value is MediaCategory {
  return typeof value === 'string' && MEDIA_CATEGORY_SET.has(value);
}

export function isUuidLike(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

/**
 * Normalize a file extension (without leading dot). Rejects anything outside
 * lowercase ASCII letters/digits to prevent double-extension or traversal tricks.
 */
export function sanitizeExtension(ext: string): string {
  const cleaned = ext.trim().toLowerCase().replace(/^\.+/, '');
  if (!SAFE_EXT_PATTERN.test(cleaned)) {
    throw new MediaStorageError(
      'R2_KEY_INVALID',
      'امتداد الملف غير صالح',
      400,
    );
  }
  return cleaned;
}

/**
 * Sanitize an original user filename for safe storage as metadata / Content-Disposition.
 * Never used to construct the R2 object key.
 */
export function sanitizeOriginalFilename(raw: string | null | undefined, fallback = 'file'): string {
  if (typeof raw !== 'string') return fallback;
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f"'<>|:*?`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
  return cleaned;
}

/**
 * Reject malformed keys, path traversal, backslashes, encoded traversal,
 * control characters, leading/trailing slashes, and empty segments.
 */
export function isValidObjectKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  if (!key || key.length > R2_KEY_MAX_LENGTH) return false;
  if (key.startsWith('/') || key.endsWith('/')) return false;
  if (key.includes('\\') || key.includes('//') || key.includes('..') || key.includes('%')) {
    return false;
  }
  if (/[\u0000-\u001f\u007f\s]/.test(key)) return false;

  const parts = key.split('/');
  if (parts.length !== 4) return false;
  if (parts[0] !== 'uploads') return false;
  if (!UUID_PATTERN.test(parts[1])) return false;
  if (!MEDIA_CATEGORY_SET.has(parts[2])) return false;
  if (!SAFE_SEGMENT_PATTERN.test(parts[3])) return false;
  return true;
}

export interface ParsedObjectKey {
  churchId: string;
  category: MediaCategory;
  fileName: string;
}

export function parseObjectKey(key: string): ParsedObjectKey | null {
  if (!isValidObjectKey(key)) return null;
  const [, churchId, category, fileName] = key.split('/');
  return {
    churchId: churchId.toLowerCase(),
    category: category as MediaCategory,
    fileName,
  };
}

/**
 * Build a deterministic or random tenant-scoped object key:
 * `uploads/{churchId}/{category}/{objectId}.{ext}`
 */
export function buildObjectKey(input: {
  churchId: string;
  category: MediaCategory;
  ext: string;
  objectId?: string;
}): string {
  if (!isUuidLike(input.churchId)) {
    throw new MediaStorageError('R2_KEY_INVALID', 'معرّف الكنيسة غير صالح', 400);
  }
  if (!isValidMediaCategory(input.category)) {
    throw new MediaStorageError('R2_KEY_INVALID', 'تصنيف الوسائط غير صالح', 400);
  }
  const objectId = input.objectId ? input.objectId.trim().toLowerCase() : randomUUID();
  if (!isUuidLike(objectId)) {
    throw new MediaStorageError('R2_KEY_INVALID', 'معرّف الملف غير صالح', 400);
  }
  const ext = sanitizeExtension(input.ext);
  const key = `uploads/${input.churchId.trim().toLowerCase()}/${input.category}/${objectId}.${ext}`;
  if (!isValidObjectKey(key)) {
    throw new MediaStorageError('R2_KEY_INVALID', 'مفتاح الملف غير صالح', 400);
  }
  return key;
}

/**
 * Enforce strict tenant isolation on every R2 key before any get/head/put/delete/sign.
 * Throws `R2_KEY_INVALID` on malformed/traversal keys and `R2_KEY_FORBIDDEN` when
 * the key belongs to a different church.
 */
export function assertKeyBelongsToChurch(key: string, churchId: string): ParsedObjectKey {
  if (!isUuidLike(churchId)) {
    throw new MediaStorageError('R2_KEY_FORBIDDEN', 'سياق الكنيسة غير صالح', 403);
  }
  const parsed = parseObjectKey(key);
  if (!parsed) {
    throw new MediaStorageError('R2_KEY_INVALID', 'مفتاح الملف غير صالح', 400);
  }
  if (parsed.churchId !== churchId.trim().toLowerCase()) {
    throw new MediaStorageError(
      'R2_KEY_FORBIDDEN',
      'غير مسموح بالوصول إلى وسائط كنيسة أخرى',
      403,
    );
  }
  return parsed;
}

export function formatR2Ref(key: string): string {
  if (!isValidObjectKey(key)) {
    throw new MediaStorageError('R2_KEY_INVALID', 'مفتاح الملف غير صالح', 400);
  }
  return `${R2_REF_PREFIX}${key}`;
}

export function isR2Ref(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.trim().startsWith(R2_REF_PREFIX);
}

export function parseR2Ref(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(R2_REF_PREFIX)) return null;
  const key = trimmed.slice(R2_REF_PREFIX.length);
  return isValidObjectKey(key) ? key : null;
}

/** Map a trusted upload folder + category to the canonical R2 prefix category. */
export function resolveImageCategory(folder: string): MediaCategory {
  const normalized = folder.trim().toLowerCase();
  if (normalized === 'children' || normalized === 'child') return 'children';
  if (normalized === 'classes' || normalized === 'class') return 'classes';
  if (normalized === 'news') return 'news';
  return 'avatars';
}
