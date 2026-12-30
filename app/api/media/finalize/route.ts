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
import { ValidationError } from '@/src/server/validation';
import {
  attachUploadedClassLibraryFile,
  LIBRARY_CATEGORIES,
  mediaCategoryForLibraryCategory,
} from '@/src/server/class-library';
import {
  authorizeMediaUpload,
  formatR2Ref,
  isMediaStorageError,
  isR2Configured,
  verifyUploadedObject,
  verifyUploadToken,
} from '@/src/server/media';

function mapVerificationFailure(code: string, message: string): Response {
  if (code === 'OBJECT_NOT_FOUND') return notFound(message);
  if (code === 'INVALID_KEY') return forbidden('مفتاح الملف غير مصرح به لهذه الكنيسة');
  return badRequest(message);
}

/**
 * Server-side finalization for a direct-to-R2 upload.
 *
 * The signed upload token issued by `POST /api/media/upload-url` binds the
 * verified tenant, uploader, category, object key, expected size/content type,
 * optional SHA-256, and class scope. Before anything is attached to the
 * database this route re-verifies authorization, then confirms the object
 * exists (HeadObject), matches declared size/content type, and that the actual
 * bytes match the magic-byte signature and SHA-256 (GetObject).
 *
 * - `documents` / `lessons` uploads can be attached to a class library row.
 * - Other categories return a verified descriptor only; their resource-specific
 *   UI/API attachment remains a separate integration.
 */
async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const limit = await rateLimitDurable(
      `media-finalize:${auth.sub}:${getRequestIp(req)}`,
      60,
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
      return badRequest('بيانات طلب التوثيق غير صالحة');
    }

    const token = verifyUploadToken(body.uploadToken);
    if (!token) {
      return badRequest('رمز توثيق الرفع غير صالح أو منتهي الصلاحية');
    }

    const { churchId } = requireTenantContext();
    if (token.churchId !== churchId.toLowerCase()) {
      return forbidden('رمز توثيق الرفع لا يطابق الكنيسة الحالية');
    }
    if (token.userId !== auth.sub) {
      return forbidden('رمز توثيق الرفع لا يطابق المستخدم الحالي');
    }

    const access = await getAccessContext(auth);
    const authorization = await authorizeMediaUpload({
      access,
      category: token.category,
      classId: token.classId,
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

    const verified = await verifyUploadedObject({
      churchId,
      category: token.category,
      key: token.key,
      expected: {
        sizeBytes: token.sizeBytes,
        contentType: token.contentType,
        originalFileName: token.originalFileName,
        sha256: token.sha256,
      },
    });
    if (!verified.ok) {
      return mapVerificationFailure(verified.code, verified.message);
    }

    const isLibraryCategory = token.category === 'documents' || token.category === 'lessons';
    if (!isLibraryCategory) {
      return jsonResponse({
        verified: true,
        attached: false,
        key: verified.key,
        ref: formatR2Ref(verified.key),
        category: token.category,
        sizeBytes: verified.sizeBytes,
        contentType: verified.contentType,
        sha256: verified.sha256,
        originalFileName: token.originalFileName,
      });
    }

    if (!token.classId) {
      return badRequest('معرّف الفصل مطلوب لملفات مكتبة الفصل');
    }

    const rawLibraryCategory =
      typeof body.libraryCategory === 'string' ? body.libraryCategory.trim() : '';
    if (
      !rawLibraryCategory ||
      !LIBRARY_CATEGORIES.includes(
        rawLibraryCategory as (typeof LIBRARY_CATEGORIES)[number],
      )
    ) {
      return badRequest('تصنيف ملف المكتبة غير صالح');
    }
    if (mediaCategoryForLibraryCategory(rawLibraryCategory) !== token.category) {
      return badRequest('تصنيف ملف المكتبة لا يطابق تصنيف الرفع');
    }

    const attached = await attachUploadedClassLibraryFile({
      churchId,
      classId: token.classId,
      uploadedById: auth.sub,
      title: typeof body.title === 'string' ? body.title : '',
      description: typeof body.description === 'string' ? body.description : null,
      category: rawLibraryCategory,
      fileName: token.originalFileName,
      mimeType: verified.contentType,
      sizeBytes: verified.sizeBytes,
      storageKey: verified.key,
      sha256: verified.sha256,
    });
    if ('error' in attached) {
      switch (attached.error) {
        case 'class_not_found':
          return notFound('الفصل غير موجود');
        case 'storage_schema_missing':
          return jsonResponse(
            {
              code: 'R2_SCHEMA_REQUIRED',
              message: 'تخزين R2 يحتاج تحديث قاعدة بيانات الكنيسة (Migration 029)',
            },
            503,
          );
        case 'key_already_attached':
          return jsonResponse(
            {
              code: 'R2_KEY_ALREADY_ATTACHED',
              message: 'هذا الملف مرتبط مسبقًا بفصل آخر',
            },
            409,
          );
        case 'invalid_object_key':
          return badRequest('مفتاح الملف غير صالح لهذا التصنيف');
        default:
          return badRequest('بيانات الملف غير صالحة');
      }
    }

    return jsonResponse(
      {
        verified: true,
        attached: true,
        reused: attached.reused,
        file: attached.file,
      },
      attached.reused ? 200 : 201,
    );
  } catch (error: unknown) {
    if (error instanceof ValidationError) {
      return badRequest(error.message);
    }
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    console.error(
      'Finalize media upload error:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return serverError('تعذّر توثيق الملف المرفوع');
  }
}

export const POST = withTenant(POSTHandler);
