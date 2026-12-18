import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import {
  getAuthUser,
  badRequest,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { mediaVersion, serveBinaryImage } from '@/src/server/upload';
import { isUuid } from '@/src/server/validation';

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الخبر غير صالح');

    const row = await queryOne<{ image: string | null; updatedAt: Date | null }>(
      `SELECT "image", "updatedAt" FROM "news" WHERE "id" = $1 LIMIT 1`,
      [id],
    );
    if (!row?.image) return notFound('الصورة غير موجودة');

    const response = serveBinaryImage(req, row.image, mediaVersion(row.updatedAt));
    if (!response) return notFound('الصورة غير موجودة');
    return response;
  } catch (error: unknown) {
    console.error('Get news image error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل صورة الخبر');
  }
}

export const GET = withTenant(GETHandler);
