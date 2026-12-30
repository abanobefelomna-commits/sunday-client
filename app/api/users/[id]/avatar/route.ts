import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { getAuthUser, jsonResponse, notFound, unauthorized, forbidden, badRequest, serverError } from '@/src/server/middleware';
import { mediaVersion, UploadValidationError } from '@/src/server/upload';
import { syncServantAvatarForUser } from '@/src/server/servants';
import { isUuid } from '@/src/server/validation';
import { requireTenantContext } from '@/src/server/tenant/context';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import {
  deleteReplacedMediaRef,
  isMediaStorageError,
  serveTenantMediaImage,
  storeImageForTenant,
} from '@/src/server/media';

async function isAvatarStillReferenced(avatarRef: string): Promise<boolean> {
  const row = await queryOne<{ inUse: boolean }>(
    `SELECT (
       EXISTS (SELECT 1 FROM "users" WHERE "avatar" = $1)
       OR EXISTS (SELECT 1 FROM "servants" WHERE "avatar" = $1)
     ) AS "inUse"`,
    [avatarRef],
  );
  return Boolean(row?.inUse);
}

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف المستخدم غير صالح');

    const { churchId } = requireTenantContext();
    const row = await queryOne<{ avatar: string | null; updatedAt: Date | null }>(
      `SELECT "avatar", "updatedAt" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [id],
    );
    if (!row?.avatar) return notFound('الصورة غير موجودة');

    const response = await serveTenantMediaImage(req, row.avatar, churchId, mediaVersion(row.updatedAt));
    if (!response) return notFound('الصورة غير موجودة');
    return response;
  } catch (error: unknown) {
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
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
    if (!isUuid(id)) return badRequest('معرّف المستخدم غير صالح');
    if (auth.sub !== id) {
      return forbidden('يمكنك تغيير صورتك الشخصية فقط');
    }

    const limit = await rateLimitDurable(`avatar-upload:user:${auth.sub}:${getRequestIp(req)}`, 20, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    const { churchId } = requireTenantContext();
    const user = await queryOne<{ id: string; phone: string; avatar: string | null }>(
      `SELECT "id", "phone", "avatar" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [id],
    );

    if (!user) {
      return notFound('المستخدم غير موجود');
    }

    const formData = await req.formData().catch(() => null);
    if (!formData) return badRequest('بيانات الصورة غير صالحة');
    const file = formData.get('avatar');

    if (!(file instanceof File)) {
      return badRequest('ملف الصورة مطلوب');
    }

    const stored = await storeImageForTenant({
      file,
      churchId,
      category: 'avatars',
      entityType: 'user',
      entityId: id,
      uploadedById: auth.sub,
    });

    await query(
      `UPDATE "users" SET "avatar" = $1, "updatedAt" = now() WHERE "id" = $2`,
      [stored.value, id],
    );

    await syncServantAvatarForUser(user.id, stored.value);

    await deleteReplacedMediaRef({
      churchId,
      previousRef: user.avatar,
      nextRef: stored.value,
      skipIf: () => isAvatarStillReferenced(user.avatar!),
    });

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
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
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
    if (!isUuid(id)) return badRequest('معرّف المستخدم غير صالح');
    if (auth.sub !== id) {
      return forbidden('يمكنك تغيير صورتك الشخصية فقط');
    }

    const { churchId } = requireTenantContext();
    const user = await queryOne<{ id: string; phone: string; avatar: string | null }>(
      `SELECT "id", "phone", "avatar" FROM "users" WHERE "id" = $1 LIMIT 1`,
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

    await deleteReplacedMediaRef({
      churchId,
      previousRef: user.avatar,
      nextRef: null,
      skipIf: () => isAvatarStillReferenced(user.avatar!),
    });

    return jsonResponse({ message: 'تم حذف الصورة بنجاح' });
  } catch (error: unknown) {
    console.error('Delete avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف الصورة');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
