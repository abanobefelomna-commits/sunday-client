import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import {
  canReadClass,
  forbiddenServiceSelection,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  badRequest,
  forbidden,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { mediaVersion } from '@/src/server/upload';
import { isUuid } from '@/src/server/validation';
import { requireTenantContext } from '@/src/server/tenant/context';
import { isMediaStorageError, serveTenantMediaImage } from '@/src/server/media';

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الطفل غير صالح');

    const { churchId } = requireTenantContext();
    const row = await queryOne<{
      classId: string | null;
      avatar: string | null;
      updatedAt: Date | null;
    }>(
      `SELECT "classId", "avatar", "updatedAt"
       FROM "children"
       WHERE "id" = $1 AND "deletedAt" IS NULL
       LIMIT 1`,
      [id],
    );
    if (!row) return notFound('الطفل غير موجود');

    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    if (!canReadClass(access, row.classId)) return forbidden();

    const response = await serveTenantMediaImage(req, row.avatar, churchId, mediaVersion(row.updatedAt));
    if (!response) return notFound('الصورة غير موجودة');
    return response;
  } catch (error: unknown) {
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    console.error('Get child avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل صورة الطفل');
  }
}

export const GET = withTenant(GETHandler);
