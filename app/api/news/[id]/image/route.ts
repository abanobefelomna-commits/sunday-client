import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import {
  getAccessContext,
  getAuthUser,
  jsonResponse,
  badRequest,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { checkNewsPostScope } from '@/src/server/news-service';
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
    if (!isUuid(id)) return badRequest('معرّف الخبر غير صالح');

    const access = await getAccessContext(auth);
    if (!(await checkNewsPostScope(access, id)).visible) return notFound('الصورة غير موجودة');

    const { churchId } = requireTenantContext();
    const row = await queryOne<{ image: string | null; updatedAt: Date | null }>(
      `SELECT "image", "updatedAt" FROM "news" WHERE "id" = $1 LIMIT 1`,
      [id],
    );
    if (!row?.image) return notFound('الصورة غير موجودة');

    const response = await serveTenantMediaImage(req, row.image, churchId, mediaVersion(row.updatedAt));
    if (!response) return notFound('الصورة غير موجودة');
    return response;
  } catch (error: unknown) {
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    console.error('Get news image error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل صورة الخبر');
  }
}

export const GET = withTenant(GETHandler);
