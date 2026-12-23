import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  getAuthUser,
  getAccessContext,
  canManageServantRecord,
  forbiddenServiceSelection,
  jsonResponse,
  notFound,
  badRequest,
  serverError,
  unauthorized,
  forbidden,
} from '@/src/server/middleware';
import { loadServantAccessRecord } from '@/src/server/servants';
import { servantBelongsToServices } from '@/src/server/services';
import {
  mediaVersion,
  processUploadedImage,
  serveBinaryImage,
  UploadValidationError,
} from '@/src/server/upload';
import { isUuid } from '@/src/server/validation';

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الخادم غير صالح');

    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    if (
      access.privileged &&
      access.serviceScoped &&
      !access.allServices &&
      (access.adminServiceIds ?? []).length > 0 &&
      !(await servantBelongsToServices(id, access.adminServiceIds ?? []))
    ) {
      return forbidden('غير مسموح بعرض صورة خادم من خدمة أخرى');
    }

    const row = await queryOne<{ avatar: string | null; updatedAt: Date | null }>(
      `SELECT "avatar", "updatedAt" FROM "servants" WHERE "id" = $1 LIMIT 1`,
      [id],
    );
    if (!row?.avatar) return notFound('الصورة غير موجودة');

    const response = serveBinaryImage(req, row.avatar, mediaVersion(row.updatedAt));
    if (!response) return notFound('الصورة غير موجودة');
    return response;
  } catch (error: unknown) {
    console.error('Get servant avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل صورة الخادم');
  }
}

async function loadManagedServant(req: Request, id: string) {
  const auth = await getAuthUser(req);
  if (!auth) return { ok: false as const, response: unauthorized() };
  const access = await getAccessContext(auth);
  const record = await loadServantAccessRecord(id);
  if (!record) return { ok: false as const, response: notFound('الخادم غير موجود') };
  if (!canManageServantRecord(access, record)) {
    return { ok: false as const, response: forbidden('غير مسموح بإدارة صورة هذا الخادم') };
  }
  return { ok: true as const, record };
}

async function PATCHHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الخادم غير صالح');
    const managed = await loadManagedServant(req, id);
    if (!managed.ok) return managed.response;

    // A malformed or truncated multipart body is a client error, not a 500.
    const formData = await req.formData().catch(() => null);
    if (!formData) return badRequest('بيانات الصورة غير صالحة');
    const file = formData.get('avatar');
    if (!(file instanceof File)) {
      return badRequest('ملف الصورة مطلوب');
    }

    const { url } = await processUploadedImage(file, 'avatars');

    await query(
      `UPDATE "servants" SET "avatar" = $1, "updatedAt" = now() WHERE "id" = $2`,
      [url, id],
    );

    const version = mediaVersion(Date.now());
    return jsonResponse({
      message: 'تم رفع الصورة بنجاح',
      avatar: `/api/servants/${id}/avatar?v=${version}`,
      hasAvatar: true,
      avatarVersion: version,
    });
  } catch (error: unknown) {
    if (error instanceof UploadValidationError) {
      return badRequest(error.message);
    }
    console.error('Upload servant avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل رفع صورة الخادم');
  }
}

async function DELETEHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الخادم غير صالح');
    const managed = await loadManagedServant(req, id);
    if (!managed.ok) return managed.response;

    await query(
      `UPDATE "servants" SET "avatar" = NULL, "updatedAt" = now() WHERE "id" = $1`,
      [id],
    );

    return jsonResponse({ message: 'تم حذف الصورة بنجاح' });
  } catch (error: unknown) {
    console.error('Delete servant avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف صورة الخادم');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
