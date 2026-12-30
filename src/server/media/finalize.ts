import { sniffImageMime, sniffUploadedDocumentType } from '../upload.ts';
import { parseObjectKey, type MediaCategory } from './keys.ts';
import {
  getMediaObject,
  headMediaObject,
  sha256HexBuffer,
  type MediaHeadResult,
} from './storage.ts';
import {
  allowedMimeTypesForCategory,
  normalizeMimeType,
  sniffVideoMime,
} from './validation.ts';

export type FinalizeVerificationFailureCode =
  | 'INVALID_KEY'
  | 'OBJECT_NOT_FOUND'
  | 'SIZE_MISMATCH'
  | 'CONTENT_TYPE_MISMATCH'
  | 'SIGNATURE_MISMATCH'
  | 'SHA256_MISMATCH';

export type UploadedBytesVerificationResult =
  | { ok: true; detectedMimeType: string }
  | { ok: false; code: 'CONTENT_TYPE_MISMATCH' | 'SIGNATURE_MISMATCH'; message: string };

function failVerification(
  code: FinalizeVerificationFailureCode,
  message: string,
): { ok: false; code: FinalizeVerificationFailureCode; message: string } {
  return { ok: false, code, message };
}

/**
 * Verify that the actual bytes match the declared category and MIME type using
 * magic-byte sniffing. The declared content type is never trusted on its own.
 */
export function verifyUploadedObjectBytes(input: {
  category: MediaCategory;
  expectedContentType: string;
  originalFileName: string;
  body: Buffer;
}): UploadedBytesVerificationResult {
  const expectedMime = normalizeMimeType(input.expectedContentType);
  if (!allowedMimeTypesForCategory(input.category).has(expectedMime)) {
    return {
      ok: false,
      code: 'CONTENT_TYPE_MISMATCH',
      message: 'نوع الملف المعلن غير مسموح لهذا التصنيف',
    };
  }

  let detected: string | null = null;
  if (input.category === 'videos') {
    detected = sniffVideoMime(input.body);
  } else if (input.category === 'documents' || input.category === 'lessons') {
    detected = sniffUploadedDocumentType(input.body, input.originalFileName)?.mimeType ?? null;
  } else {
    detected = sniffImageMime(input.body);
  }

  if (!detected) {
    return {
      ok: false,
      code: 'SIGNATURE_MISMATCH',
      message: 'توقيع محتوى الملف لا يطابق الأنواع المسموحة',
    };
  }
  if (normalizeMimeType(detected) !== expectedMime) {
    return {
      ok: false,
      code: 'SIGNATURE_MISMATCH',
      message: 'محتوى الملف لا يطابق نوع الملف المعلن',
    };
  }
  return { ok: true, detectedMimeType: normalizeMimeType(detected) };
}

export interface VerifyUploadedObjectInput {
  churchId: string;
  category: MediaCategory;
  key: string;
  expected: {
    sizeBytes: number;
    contentType: string;
    originalFileName: string;
    sha256?: string | null;
  };
}

export type VerifyUploadedObjectResult =
  | {
      ok: true;
      key: string;
      sizeBytes: number;
      contentType: string;
      sha256: string;
      head: MediaHeadResult;
      body: Buffer;
    }
  | {
      ok: false;
      code: FinalizeVerificationFailureCode;
      message: string;
    };

/**
 * Server-side finalization verification for a direct-to-R2 upload:
 * - rejects arbitrary/foreign/category-confused object keys,
 * - confirms the object exists via HeadObject without downloading on failure,
 * - enforces declared size and content type,
 * - downloads bytes once and verifies magic-byte signature and SHA-256.
 *
 * Returns a verified descriptor; callers must only record/attach media after
 * this returns `ok: true`.
 */
export async function verifyUploadedObject(
  input: VerifyUploadedObjectInput,
): Promise<VerifyUploadedObjectResult> {
  const expectedMime = normalizeMimeType(input.expected.contentType);
  const parsed = parseObjectKey(input.key);
  if (
    !parsed ||
    parsed.churchId !== input.churchId.trim().toLowerCase() ||
    parsed.category !== input.category
  ) {
    return failVerification('INVALID_KEY', 'مفتاح الملف غير صالح لهذا التصنيف أو الكنيسة');
  }
  if (!Number.isInteger(input.expected.sizeBytes) || input.expected.sizeBytes <= 0) {
    return failVerification('SIZE_MISMATCH', 'حجم الملف المتوقع غير صالح');
  }

  const head = await headMediaObject({
    churchId: input.churchId,
    key: input.key,
  });
  if (!head) {
    return failVerification('OBJECT_NOT_FOUND', 'الملف المرفوع غير موجود في التخزين');
  }
  if (head.contentLength !== input.expected.sizeBytes) {
    return failVerification('SIZE_MISMATCH', 'حجم الملف المرفوع لا يطابق الحجم المتوقع');
  }
  if (normalizeMimeType(head.contentType) !== expectedMime) {
    return failVerification('CONTENT_TYPE_MISMATCH', 'نوع الملف المرفوع لا يطابق النوع المتوقع');
  }

  const object = await getMediaObject({
    churchId: input.churchId,
    key: input.key,
  });
  if (!object) {
    return failVerification('OBJECT_NOT_FOUND', 'الملف المرفوع غير موجود في التخزين');
  }
  if (object.body.length !== input.expected.sizeBytes) {
    return failVerification('SIZE_MISMATCH', 'حجم الملف المرفوع لا يطابق الحجم المتوقع');
  }

  const actualSha256 = sha256HexBuffer(object.body);
  const expectedSha256 = input.expected.sha256?.trim().toLowerCase() || null;
  if (expectedSha256 && expectedSha256 !== actualSha256) {
    return failVerification('SHA256_MISMATCH', 'بصمة الملف المرفوع لا تطابق البصمة المتوقعة');
  }

  const signature = verifyUploadedObjectBytes({
    category: input.category,
    expectedContentType: expectedMime,
    originalFileName: input.expected.originalFileName,
    body: object.body,
  });
  if (!signature.ok) {
    return failVerification(signature.code, signature.message);
  }

  return {
    ok: true,
    key: input.key,
    sizeBytes: object.body.length,
    contentType: signature.detectedMimeType,
    sha256: actualSha256,
    head,
    body: object.body,
  };
}
