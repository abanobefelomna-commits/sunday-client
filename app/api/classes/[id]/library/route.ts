import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  getAuthUser,
  getAccessContext,
  canReadClass,
  canWriteClass,
  jsonResponse,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import { isUuid, ValidationError } from '@/src/server/validation';
import { LIBRARY_CATEGORIES, createClassLibraryFile, listClassLibrary } from '@/src/server/class-library';
import { processUploadedDocument, UploadValidationError } from '@/src/server/upload';
import { isMediaStorageError } from '@/src/server/media';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';

async function classExists(classId: string, churchId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    `SELECT "id" FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
    [classId, churchId],
  );
  return !!row;
}

async function GETHandler(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الفصل غير صالح');

    const access = await getAccessContext(auth);
    if (!canReadClass(access, id)) return forbidden('مكتبة الفصل متاحة لخدام الفصل فقط');
    const { churchId } = requireTenantContext();
    if (!(await classExists(id, churchId))) return notFound('الفصل غير موجود');

    const { searchParams } = new URL(req.url);
    const category = searchParams.get('category');
    if (category && !LIBRARY_CATEGORIES.includes(category as (typeof LIBRARY_CATEGORIES)[number])) {
      return badRequest('تصنيف الملف غير صالح');
    }
    const data = await listClassLibrary(churchId, id, {
      search: searchParams.get('search'),
      category,
    });
    return jsonResponse({ data });
  } catch (error: unknown) {
    console.error('List class library error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب مكتبة الفصل');
  }
}

async function POSTHandler(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الفصل غير صالح');

    const access = await getAccessContext(auth);
    if (!canWriteClass(access, id)) return forbidden('رفع الملفات متاح لخادم الفصل المسؤول فقط');

    const limit = await rateLimitDurable(`class-library:${auth.sub}:${id}:${getRequestIp(req)}`, 20, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    const { churchId } = requireTenantContext();
    if (!(await classExists(id, churchId))) return notFound('الفصل غير موجود');

    const form = await req.formData().catch(() => null);
    if (!form) return badRequest('بيانات الملف غير صالحة');
    const file = form.get('file');
    if (!(file instanceof File)) return badRequest('ملف المكتبة مطلوب');

    const document = await processUploadedDocument(file);
    const rawTitle = typeof form.get('title') === 'string' ? String(form.get('title')).trim() : '';
    const title = (rawTitle || document.filename.replace(/\.[^.]+$/, '')).slice(0, 180);
    const description = typeof form.get('description') === 'string' ? String(form.get('description')) : '';
    const category = typeof form.get('category') === 'string' ? String(form.get('category')) : 'lesson';

    const result = await createClassLibraryFile({
      churchId,
      classId: id,
      uploadedById: auth.sub,
      title,
      description,
      category,
      fileName: document.filename,
      mimeType: document.mimeType,
      sizeBytes: document.size,
      content: document.buffer,
    });
    if ('error' in result) {
      if (result.error === 'class_not_found') return notFound('الفصل غير موجود');
      return badRequest('بيانات الملف غير صالحة');
    }

    await recordAudit({
      actorId: auth.sub,
      action: 'class.library.upload',
      entityType: 'class_library_file',
      entityId: result.file.id,
      after: { classId: id, category, sizeBytes: document.size, mimeType: document.mimeType },
      ip: requestIp(req),
    });
    return jsonResponse({ file: result.file, message: 'تم رفع الملف إلى مكتبة الفصل' }, 201);
  } catch (error: unknown) {
    if (error instanceof UploadValidationError || error instanceof ValidationError) {
      return badRequest(error.message);
    }
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    console.error('Upload class library file error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل رفع الملف');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
