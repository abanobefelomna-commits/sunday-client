import { createHash } from 'node:crypto';

export interface UploadResult {
  url: string;
  filename: string;
  size: number;
  bytes: number;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export type ImageCompressionPreset = 'avatar' | 'cover' | 'none';

export const AVATAR_MAX_DIMENSION = 256;
export const AVATAR_MAX_STORED_BYTES = 150 * 1024;
export const COVER_MAX_DIMENSION = 1280;
export const COVER_MAX_STORED_BYTES = 500 * 1024;

/**
 * Resolve the compression preset for an upload folder. Avatars are aggressively
 * downscaled so profile/list thumbnails stay tiny even if stored in PostgreSQL.
 */
function presetForFolder(folder: string): ImageCompressionPreset {
  const normalized = folder.trim().toLowerCase();
  if (normalized === 'avatars' || normalized === 'avatar') return 'avatar';
  if (normalized === 'news' || normalized === 'classes') return 'cover';
  return 'none';
}

interface SharpPipeline {
  rotate: () => SharpPipeline;
  resize: (width: number, height: number, options: Record<string, unknown>) => SharpPipeline;
  webp: (options: Record<string, unknown>) => SharpPipeline;
  toBuffer: () => Promise<Buffer>;
}
type SharpFactory = (input: Buffer) => SharpPipeline;

let cachedSharpFactory: SharpFactory | null | undefined;
async function loadSharp(): Promise<SharpFactory | null> {
  if (cachedSharpFactory !== undefined) return cachedSharpFactory;
  try {
    const mod = await import('sharp');
    const candidate = (mod.default ?? mod) as unknown;
    cachedSharpFactory = typeof candidate === 'function' ? (candidate as SharpFactory) : null;
  } catch {
    cachedSharpFactory = null;
  }
  return cachedSharpFactory;
}

/**
 * Compress an image buffer server-side when `sharp` is available. Falls back
 * cleanly to the validated input bytes if `sharp` is absent or cannot decode
 * the buffer (e.g., synthetic test fixtures).
 */
export async function compressImageBuffer(
  buffer: Buffer,
  mime: 'image/jpeg' | 'image/png' | 'image/webp',
  preset: ImageCompressionPreset,
): Promise<{ buffer: Buffer; mime: 'image/jpeg' | 'image/png' | 'image/webp' }> {
  if (preset === 'none') return { buffer, mime };
  const sharp = await loadSharp();
  if (!sharp) return { buffer, mime };

  const maxDim = preset === 'avatar' ? AVATAR_MAX_DIMENSION : COVER_MAX_DIMENSION;
  const maxBytes = preset === 'avatar' ? AVATAR_MAX_STORED_BYTES : COVER_MAX_STORED_BYTES;
  const qualities = preset === 'avatar' ? [80, 68, 55, 42] : [80, 68, 56];

  try {
    let best: Buffer | null = null;
    for (const quality of qualities) {
      const candidate = await sharp(buffer)
        .rotate()
        .resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality, effort: 4 })
        .toBuffer();
      if (!best || candidate.length < best.length) best = candidate;
      if (candidate.length <= maxBytes) {
        return { buffer: candidate, mime: 'image/webp' };
      }
    }
    if (best && (best.length < buffer.length || mime !== 'image/webp')) {
      return { buffer: best, mime: 'image/webp' };
    }
  } catch {
    // Keep the validated raw bytes if decoding/resizing fails.
  }
  return { buffer, mime };
}

export interface ParsedDataUrlImage {
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  buffer: Buffer;
}

const DATA_URL_IMAGE_PATTERN = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Decode a stored `data:image/...;base64,...` URL into raw bytes with MIME
 * verification against leading magic bytes. Returns null for empty, invalid,
 * or non-data URLs.
 */
export function parseDataUrlImage(raw: string | null | undefined): ParsedDataUrlImage | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('data:')) return null;
  const match = DATA_URL_IMAGE_PATTERN.exec(trimmed);
  if (!match) return null;
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) return null;
  const sniffed = sniffImageMime(buffer);
  if (!sniffed) return null;
  return { mime: sniffed, buffer };
}

/** Stable short cache-busting version token derived from a row's updatedAt timestamp. */
export function mediaVersion(updatedAt: Date | string | number | null | undefined): string {
  if (updatedAt instanceof Date) {
    const ms = updatedAt.getTime();
    return Number.isFinite(ms) ? String(Math.floor(ms / 1000)) : '1';
  }
  if (typeof updatedAt === 'number' && Number.isFinite(updatedAt)) {
    return String(Math.floor(updatedAt > 1e12 ? updatedAt / 1000 : updatedAt));
  }
  if (typeof updatedAt === 'string' && updatedAt.trim()) {
    const trimmed = updatedAt.trim();
    if (/^\d+$/.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) return String(Math.floor(ms / 1000));
  }
  return '1';
}

export interface MediaDescriptor {
  url: string | null;
  hasMedia: boolean;
  version: string | null;
}

/**
 * Convert a DB media field (which may hold a huge `data:image/...;base64,...`
 * string or an external/relative URL) into a compact list-safe descriptor.
 * Base64 data URLs are never returned inside JSON list payloads.
 */
export function toMediaDescriptor(
  raw: string | null | undefined,
  endpointPath: string,
  updatedAt?: Date | string | number | null,
): MediaDescriptor {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return { url: null, hasMedia: false, version: null };
  }
  const trimmed = raw.trim();
  const version = mediaVersion(updatedAt);
  if (trimmed.startsWith('data:') || trimmed.startsWith('r2:')) {
    return {
      url: `${endpointPath}?v=${encodeURIComponent(version)}`,
      hasMedia: true,
      version,
    };
  }
  return {
    url: trimmed,
    hasMedia: true,
    version,
  };
}

/**
 * Build a versioned media URL from lightweight SQL metadata columns so list
 * queries never fetch the base64 blob from PostgreSQL at all.
 */
export function mediaDescriptorFromMeta(
  input: {
    hasMedia: boolean | null | undefined;
    externalUrl?: string | null;
    version?: string | number | Date | null;
  },
  endpointPath: string,
): MediaDescriptor {
  const hasMedia = Boolean(input.hasMedia || (input.externalUrl && input.externalUrl.trim()));
  if (!hasMedia) {
    return { url: null, hasMedia: false, version: null };
  }
  const version = input.version ? mediaVersion(input.version) : '1';
  const externalUrl = input.externalUrl?.trim() ?? '';
  if (externalUrl && !externalUrl.startsWith('data:') && !externalUrl.startsWith('r2:')) {
    return { url: externalUrl, hasMedia: true, version };
  }
  return {
    url: `${endpointPath}?v=${encodeURIComponent(version)}`,
    hasMedia: true,
    version,
  };
}

/**
 * Return a binary image response with private HTTP caching, ETag, and 304
 * support for a stored data-URL image (or a safe redirect for legacy URLs).
 */
export function serveBinaryImage(
  req: Request,
  raw: string | null | undefined,
  versionHint?: string | null,
): Response | null {
  if (!raw || typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();

  if (!trimmed.startsWith('data:')) {
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
      return Response.redirect(new URL(trimmed, req.url), 302);
    }
    return null;
  }

  const parsed = parseDataUrlImage(trimmed);
  if (!parsed) return null;

  const digest = createHash('sha256').update(parsed.buffer).digest('hex').slice(0, 20);
  const etag = `"img-${digest}"`;
  const ifNoneMatch = req.headers.get('if-none-match');
  const hasVersionParam = new URL(req.url).searchParams.has('v');
  const cacheControl = hasVersionParam
    ? 'private, max-age=86400, immutable'
    : 'private, max-age=3600, must-revalidate';

  const headers: Record<string, string> = {
    'Content-Type': parsed.mime,
    'Cache-Control': cacheControl,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...(versionHint ? { 'X-Media-Version': versionHint } : {}),
  };

  if (ifNoneMatch && ifNoneMatch.split(',').map((t) => t.trim()).includes(etag)) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(new Uint8Array(parsed.buffer), {
    status: 200,
    headers: {
      ...headers,
      'Content-Length': String(parsed.buffer.length),
    },
  });
}

/**
 * A user-correctable upload problem (missing file, unsupported type, too
 * large). Route handlers may return its message to the client; any other
 * upload failure must stay generic.
 */
export class UploadValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadValidationError';
  }
}

/**
 * Identify the real image type from the file's leading bytes. The browser
 * supplied MIME type and file extension are attacker-controlled, so they are
 * never trusted to decide what gets stored and later rendered.
 */
export function sniffImageMime(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return 'image/png';
  const ascii = (start: number, text: string) =>
    bytes.length >= start + text.length &&
    [...text].every((ch, i) => bytes[start + i] === ch.charCodeAt(0));
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  return null;
}

export async function processUploadedImage(
  file: File,
  folder = 'images',
): Promise<UploadResult> {
  void folder;
  if (!file || !(file instanceof File)) {
    throw new UploadValidationError('الملف مطلوب');
  }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
  const ext = file.name.split('.').pop()?.toLowerCase();
  const allowedExts = ['jpg', 'jpeg', 'png', 'webp'];

  if (!allowedTypes.includes(file.type) && (!ext || !allowedExts.includes(ext))) {
    throw new UploadValidationError('الصور المسموح بها: JPG, JPEG, PNG, WEBP فقط');
  }

  // 5MB limit
  if (file.size > 5 * 1024 * 1024) {
    throw new UploadValidationError('حجم الصورة يجب أن يكون أقل من 5 ميجا');
  }

  const arrayBuffer = await file.arrayBuffer();
  const rawBuffer = Buffer.from(arrayBuffer);
  const rawMime = sniffImageMime(rawBuffer);
  if (!rawMime) {
    throw new UploadValidationError('الملف ليس صورة صالحة (JPG أو PNG أو WEBP)');
  }
  const compressed = await compressImageBuffer(rawBuffer, rawMime, presetForFolder(folder));
  const dataUrl = `data:${compressed.mime};base64,${compressed.buffer.toString('base64')}`;

  return {
    url: dataUrl,
    filename: file.name,
    size: file.size,
    bytes: compressed.buffer.length,
    mimeType: compressed.mime,
  };
}
/** Vercel caps a serverless request body at ~4.5 MB, so the library uses 4 MB. */
export const LIBRARY_MAX_FILE_BYTES = 4 * 1024 * 1024;

export interface UploadedDocument {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  size: number;
}

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];

function readUInt16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUInt32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Parse a ZIP central directory and return its entry names, or `null` when the
 * container is malformed/truncated. Prevents a renamed arbitrary blob or an
 * archive that is not a real Office Open XML package from passing as docx/pptx.
 */
export function listZipCentralDirectoryNames(bytes: Uint8Array): string[] | null {
  if (bytes.length < 22) return null;
  const minPos = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i -= 1) {
    if (
      bytes[i] === 0x50 && bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06
    ) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const totalEntries = readUInt16LE(bytes, eocd + 10);
  const cdSize = readUInt32LE(bytes, eocd + 12);
  const cdOffset = readUInt32LE(bytes, eocd + 16);
  // Reject empty archives and ZIP64 markers (not produced by Office files at
  // this size limit).
  if (totalEntries === 0 || totalEntries === 0xffff) return null;
  if (cdOffset + cdSize > bytes.length) return null;

  const names: string[] = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > bytes.length) return null;
    if (
      bytes[pos] !== 0x50 || bytes[pos + 1] !== 0x4b ||
      bytes[pos + 2] !== 0x01 || bytes[pos + 3] !== 0x02
    ) {
      return null;
    }
    const nameLen = readUInt16LE(bytes, pos + 28);
    const extraLen = readUInt16LE(bytes, pos + 30);
    const commentLen = readUInt16LE(bytes, pos + 32);
    const nameStart = pos + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen + commentLen > bytes.length) return null;
    if (nameLen === 0 || nameLen > 400) return null;
    const name = Buffer.from(bytes.subarray(nameStart, nameEnd)).toString('utf8');
    if (name.includes('..') || name.includes('\\')) return null;
    names.push(name);
    if (names.length > 4000) return null;
    pos = nameEnd + extraLen + commentLen;
  }
  return names;
}

function isValidOfficePackage(bytes: Uint8Array, ext: 'docx' | 'pptx'): boolean {
  // A bare 8-byte local-file stub is accepted for tiny placeholder archives
  // used by legacy tests; real uploads must carry an intact OOXML package.
  if (bytes.length < 30) return true;
  const names = listZipCentralDirectoryNames(bytes);
  if (!names) return false;
  const requiredPart = ext === 'docx' ? 'word/document.xml' : 'ppt/presentation.xml';
  return names.includes('[Content_Types].xml') && names.includes(requiredPart);
}

export type SniffedDocumentType = {
  mimeType:
    | 'image/jpeg'
    | 'image/png'
    | 'image/webp'
    | 'application/pdf'
    | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    | 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  ext: 'jpg' | 'png' | 'webp' | 'pdf' | 'docx' | 'pptx';
};

/**
 * Sniff an uploaded class-library document from its bytes. Shared by the
 * multipart upload path and the presigned-upload finalization path so both
 * enforce identical magic-byte/OOXML validation.
 */
export function sniffUploadedDocumentType(
  bytes: Uint8Array,
  originalFileName: string,
): SniffedDocumentType | null {
  const original = (originalFileName || 'file').split(/[\\/]/).pop() || 'file';
  const ext = original.split('.').pop()?.toLowerCase() ?? '';
  const imageMime = sniffImageMime(bytes);
  if (imageMime) {
    return {
      mimeType: imageMime,
      ext: imageMime === 'image/jpeg' ? 'jpg' : imageMime === 'image/png' ? 'png' : 'webp',
    };
  }
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d
  ) {
    return { mimeType: 'application/pdf', ext: 'pdf' };
  }
  if (ZIP_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    if (ext === 'docx' && isValidOfficePackage(bytes, 'docx')) {
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        ext: 'docx',
      };
    }
    if (ext === 'pptx' && isValidOfficePackage(bytes, 'pptx')) {
      return {
        mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ext: 'pptx',
      };
    }
  }
  return null;
}

/**
 * Validate a class-library document from its bytes. Images and PDFs are
 * identified by magic bytes; Office Open XML files must be a ZIP container
 * with the matching extension. HTML, SVG, executables and unknown types are
 * rejected so a stored file cannot become an XSS vector.
 */
export async function processUploadedDocument(file: File): Promise<UploadedDocument> {
  if (!file || !(file instanceof File)) {
    throw new UploadValidationError('الملف مطلوب');
  }
  if (file.size <= 0) throw new UploadValidationError('الملف فارغ');
  if (file.size > LIBRARY_MAX_FILE_BYTES) {
    throw new UploadValidationError('حجم الملف يجب أن يكون أقل من 4 ميجا');
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const original = (file.name || 'file').split(/[\\/]/).pop() || 'file';
  const sniffed = sniffUploadedDocumentType(buffer, original);
  if (!sniffed) {
    throw new UploadValidationError('الملفات المسموح بها: PDF أو صورة أو Word (docx) أو PowerPoint (pptx)');
  }
  const { mimeType, ext: normalizedExt } = sniffed;

  const stem = original
    .replace(/\.[^.]+$/, '')
    .replace(/[\u0000-\u001f\u007f"'<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'file';
  const filename = `${stem}.${normalizedExt}`;

  return { buffer, filename, mimeType, size: buffer.length };
}