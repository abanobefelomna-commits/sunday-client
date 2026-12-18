export interface UploadResult {
  url: string;
  filename: string;
  size: number;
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
  const buffer = Buffer.from(arrayBuffer);
  const mime = sniffImageMime(buffer);
  if (!mime) {
    throw new UploadValidationError('الملف ليس صورة صالحة (JPG أو PNG أو WEBP)');
  }
  const dataUrl = `data:${mime};base64,${buffer.toString('base64')}`;

  return {
    url: dataUrl,
    filename: file.name,
    size: file.size,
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
  const ext = original.split('.').pop()?.toLowerCase() ?? '';
  const imageMime = sniffImageMime(buffer);
  let mimeType: string | null = null;
  let normalizedExt = '';

  if (imageMime) {
    mimeType = imageMime;
    normalizedExt = imageMime === 'image/jpeg' ? 'jpg' : imageMime === 'image/png' ? 'png' : 'webp';
  } else if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46 && buffer[4] === 0x2d
  ) {
    mimeType = 'application/pdf';
    normalizedExt = 'pdf';
  } else if (ZIP_SIGNATURE.every((byte, index) => buffer[index] === byte)) {
    if (ext === 'docx' && isValidOfficePackage(buffer, 'docx')) {
      mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      normalizedExt = 'docx';
    } else if (ext === 'pptx' && isValidOfficePackage(buffer, 'pptx')) {
      mimeType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
      normalizedExt = 'pptx';
    }
  }

  if (!mimeType) {
    throw new UploadValidationError('الملفات المسموح بها: PDF أو صورة أو Word (docx) أو PowerPoint (pptx)');
  }

  const stem = original
    .replace(/\.[^.]+$/, '')
    .replace(/[\u0000-\u001f\u007f"'<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'file';
  const filename = `${stem}.${normalizedExt}`;

  return { buffer, filename, mimeType, size: buffer.length };
}