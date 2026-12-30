import type { MediaCategory } from './keys.ts';
import { MediaStorageError } from './errors.ts';

export const MEDIA_SIZE_LIMITS: Record<MediaCategory, number> = {
  avatars: 5 * 1024 * 1024,
  children: 5 * 1024 * 1024,
  classes: 5 * 1024 * 1024,
  news: 3 * 1024 * 1024,
  documents: 25 * 1024 * 1024,
  lessons: 25 * 1024 * 1024,
  videos: 100 * 1024 * 1024,
};

/** Direct serverless route upload ceiling (Vercel request body limit is ~4.5 MB). */
export const DIRECT_DOCUMENT_MAX_BYTES = 4 * 1024 * 1024;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

export const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
]);

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

export function extensionForMimeType(mimeType: string): string | null {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return MIME_TO_EXT[normalized] ?? null;
}

export function normalizeMimeType(mimeType: string): string {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return normalized === 'image/jpg' ? 'image/jpeg' : normalized;
}

export function allowedMimeTypesForCategory(category: MediaCategory): Set<string> {
  if (category === 'videos') return ALLOWED_VIDEO_MIME_TYPES;
  if (category === 'documents' || category === 'lessons') return ALLOWED_DOCUMENT_MIME_TYPES;
  return ALLOWED_IMAGE_MIME_TYPES;
}

/**
 * Identify MP4 (`ftyp` box at offset 4) or WebM (EBML header `1A 45 DF A3`).
 */
export function sniffVideoMime(bytes: Uint8Array): 'video/mp4' | 'video/webm' | null {
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 && // f
    bytes[5] === 0x74 && // t
    bytes[6] === 0x79 && // y
    bytes[7] === 0x70    // p
  ) {
    return 'video/mp4';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return 'video/webm';
  }
  return null;
}

/**
 * Validate metadata for a presigned direct-to-R2 upload request before minting
 * a short-lived signed PUT URL.
 */
export function validatePresignedUploadRequest(input: {
  category: MediaCategory;
  contentType: string;
  sizeBytes: number;
}): { mimeType: string; ext: string; maxBytes: number } {
  const mimeType = normalizeMimeType(input.contentType);
  const allowed = allowedMimeTypesForCategory(input.category);
  if (!allowed.has(mimeType)) {
    throw new MediaStorageError(
      'R2_VALIDATION_FAILED',
      'نوع الملف غير مسموح به لهذا التصنيف',
      400,
    );
  }
  const ext = extensionForMimeType(mimeType);
  if (!ext) {
    throw new MediaStorageError(
      'R2_VALIDATION_FAILED',
      'امتداد الملف غير مدعوم',
      400,
    );
  }
  const maxBytes = MEDIA_SIZE_LIMITS[input.category];
  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    throw new MediaStorageError(
      'R2_VALIDATION_FAILED',
      'حجم الملف غير صالح',
      400,
    );
  }
  if (input.sizeBytes > maxBytes) {
    throw new MediaStorageError(
      'R2_VALIDATION_FAILED',
      `حجم الملف يتجاوز الحد المسموح (${Math.round(maxBytes / (1024 * 1024))} ميجابايت)`,
      413,
    );
  }
  return { mimeType, ext, maxBytes };
}
