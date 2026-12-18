import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { getAuthUser, jsonResponse, notFound, unauthorized, forbidden, badRequest, serverError } from '@/src/server/middleware';
import { mediaVersion, processUploadedImage, serveBinaryImage, UploadValidationError } from '@/src/server/upload';
import { syncServantAvatarForUser } from '@/src/server/servants';
import { isUuid } from '@/src/server/validation';

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف المستخدم غير صالح');

    const row = await queryOne<{ avatar: string | null; updatedAt: Date | null }>(
      `SELECT "avatar", "updatedAt" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [id],
    );
    if (!row?.avatar) return notFound('الصورة غير موجودة');

    const response = serveBinaryImage(req, row.avatar, mediaVersion(row.updatedAt));
    if (!response) return notFound('الصورة غير موجودة');
    return response;
  } catch (error: unknown) {
    console.error('Get user avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تحميل صورة المستخدم');
  }
}

async function PATCHHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    const { id } = await params;

    if (!auth) {
      return unauthorized();
    }
    if (auth.sub !== id) {
      return forbidden('يمكنك تغيير صورتك الشخصية فقط');
    }

    const user = await queryOne<{ id: string; phone: string }>(
      `SELECT "id", "phone" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [id],
    );

    if (!user) {
      return notFound('المستخدم غير موجود');
    }

    const formData = await req.formData();
    const file = formData.get('avatar') as File | null;

    if (!file) {
      return badRequest('ملف الصورة مطلوب');
    }

    const { url } = await processUploadedImage(file, 'avatars');

    await query(
      `UPDATE "users" SET "avatar" = $1, "updatedAt" = now() WHERE "id" = $2`,
      [url, id],
    );

    await syncServantAvatarForUser(user.id, url);

    const version = mediaVersion(Date.now());
    return jsonResponse({
      message: 'تم رفع الصورة بنجاح',
      avatar: `/api/users/${id}/avatar?v=${version}`,
      hasAvatar: true,
      avatarVersion: version,
    });
  } catch (error: unknown) {
    if (error instanceof UploadValidationError) {
      return badRequest(error.message);
    }
    console.error('Upload avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل رفع الصورة');
  }
}

async function DELETEHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    const { id } = await params;

    if (!auth) {
      return unauthorized();
    }
    if (auth.sub !== id) {
      return forbidden('يمكنك تغيير صورتك الشخصية فقط');
    }

    const user = await queryOne<{ id: string; phone: string }>(
      `SELECT "id", "phone" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [id],
    );

    if (!user) {
      return notFound('المستخدم غير موجود');
    }

    await query(
      `UPDATE "users" SET "avatar" = NULL, "updatedAt" = now() WHERE "id" = $1`,
      [id],
    );

    await syncServantAvatarForUser(user.id, null);

    return jsonResponse({ message: 'تم حذف الصورة بنجاح' });
  } catch (error: unknown) {
    console.error('Delete avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف الصورة');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
