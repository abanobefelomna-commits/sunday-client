import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  badRequest,
  forbidden,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { rateLimitDurable } from '@/src/server/rate-limit';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import {
  authorizeMediaUpload,
  createUploadToken,
  formatR2Ref,
  getSignedUploadUrl,
  isMediaStorageError,
  isR2Configured,
  isValidMediaCategory,
  sanitizeOriginalFilename,
  validatePresignedUploadRequest,
} from '@/src/server/media';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const UPLOAD_TOKEN_GRACE_SECONDS = 15 * 60;

/**
 * Issue a short-lived presigned PUT URL for direct-to-R2 uploads (videos and
 * large documents/lessons that exceed the serverless ~4.5 MB body ceiling),
 * and a signed upload token required by `POST /api/media/finalize`.
 *
 * Security invariants:
 * - Always authenticated and rate-limited.
 * - `churchId` comes strictly from the verified tenant context; any client-
 *   supplied `churchId` is ignored and never used in object key generation.
 * - Role/class authorization is verified per category before signing, and the
 *   referenced class must exist, be active in the verified tenant, and not be
 *   deleted.
 * - The finalization token binds the verified tenant, uploader, category,
 *   object key, expected size/content type, optional SHA-256, and class scope.
 */
async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const limit = await rateLimitDurable(
      `media-upload-url:${auth.sub}:${getRequestIp(req)}`,
      30,
      60 * 60,
    );
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    if (!isR2Configured()) {
      return jsonResponse(
        {
          code: 'R2_NOT_CONFIGURED',
          message: 'خدمة تخزين الوسائط (R2) غير مهيأة حاليًا',
        },
        503,
      );
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return badRequest('بيانات طلب الرفع غير صالحة');
    }

    const category = body.category;
    if (!isValidMediaCategory(category)) {
      return badRequest('تصنيف الوسائط غير صالح');
    }

    const contentType = typeof body.contentType === 'string' ? body.contentType : '';
    const sizeBytes = typeof body.sizeBytes === 'number' ? body.sizeBytes : Number(body.sizeBytes);
    const originalFileName = sanitizeOriginalFilename(
      typeof body.fileName === 'string' ? body.fileName : null,
      'file',
    );
    const classId =
      typeof body.classId === 'string' && body.classId.trim() ? body.classId.trim() : null;
    let expectedSha256: string | null = null;
    if (body.sha256 !== undefined && body.sha256 !== null) {
      if (typeof body.sha256 !== 'string' || !SHA256_HEX_RE.test(body.sha256.trim())) {
        return badRequest('قيمة SHA-256 غير صالحة');
      }
      expectedSha256 = body.sha256.trim().toLowerCase();
    }

    const { churchId } = requireTenantContext();
    const access = await getAccessContext(auth);
    const authorization = await authorizeMediaUpload({
      access,
      category,
      classId,
      churchId,
    });
    if (!authorization.allowed) {
      if (authorization.code === 'CLASS_ID_REQUIRED') {
        return badRequest(authorization.message);
      }
      if (authorization.code === 'CLASS_NOT_FOUND') {
        return notFound(authorization.message);
      }
      return forbidden(authorization.message);
    }

    const validated = validatePresignedUploadRequest({
      category,
      contentType,
      sizeBytes,
    });

    const signed = await getSignedUploadUrl({
      churchId,
      category,
      contentType: validated.mimeType,
      ext: validated.ext,
      contentLength: Math.floor(sizeBytes),
    });

    const uploadToken = createUploadToken({
      churchId,
      category,
      key: signed.key,
      userId: auth.sub,
      sizeBytes: Math.floor(sizeBytes),
      contentType: validated.mimeType,
      originalFileName,
      classId: authorization.requiresActiveClass ? classId : null,
      sha256: expectedSha256,
      ttlSeconds: signed.expiresInSeconds + UPLOAD_TOKEN_GRACE_SECONDS,
    });

    return jsonResponse(
      {
        uploadUrl: signed.url,
        objectKey: signed.key,
        ref: formatR2Ref(signed.key),
        uploadToken,
        finalizeUrl: '/api/media/finalize',
        method: 'PUT',
        expiresInSeconds: signed.expiresInSeconds,
        maxBytes: validated.maxBytes,
        headers: {
          'Content-Type': validated.mimeType,
        },
        fileName: originalFileName,
      },
      201,
    );
  } catch (error: unknown) {
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    console.error('Create media upload URL error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذّر تجهيز رابط رفع الملف');
  }
}

export const POST = withTenant(POSTHandler);
