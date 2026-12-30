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
import { mediaVersion, UploadValidationError } from '@/src/server/upload';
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

    const { churchId } = requireTenantContext();
    const row = await queryOne<{ avatar: string | null; updatedAt: Date | null }>(
      `SELECT "avatar", "updatedAt" FROM "servants" WHERE "id" = $1 LIMIT 1`,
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
  return { ok: true as const, auth, record };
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

    const limit = await rateLimitDurable(`avatar-upload:servant:${managed.auth.sub}:${getRequestIp(req)}`, 30, 60 * 60);
    if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

    // A malformed or truncated multipart body is a client error, not a 500.
    const formData = await req.formData().catch(() => null);
    if (!formData) return badRequest('بيانات الصورة غير صالحة');
    const file = formData.get('avatar');
    if (!(file instanceof File)) {
      return badRequest('ملف الصورة مطلوب');
    }

    const { churchId } = requireTenantContext();
    const existing = await queryOne<{ avatar: string | null }>(
      `SELECT "avatar" FROM "servants" WHERE "id" = $1 LIMIT 1`,
      [id],
    );

    const stored = await storeImageForTenant({
      file,
      churchId,
      category: 'avatars',
      entityType: 'servant',
      entityId: id,
      uploadedById: managed.auth.sub,
    });

    await query(
      `UPDATE "servants" SET "avatar" = $1, "updatedAt" = now() WHERE "id" = $2`,
      [stored.value, id],
    );

    if (existing?.avatar) {
      await deleteReplacedMediaRef({
        churchId,
        previousRef: existing.avatar,
        nextRef: stored.value,
        skipIf: () => isAvatarStillReferenced(existing.avatar!),
      });
    }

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
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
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

    const { churchId } = requireTenantContext();
    const existing = await queryOne<{ avatar: string | null }>(
      `SELECT "avatar" FROM "servants" WHERE "id" = $1 LIMIT 1`,
      [id],
    );

    await query(
      `UPDATE "servants" SET "avatar" = NULL, "updatedAt" = now() WHERE "id" = $1`,
      [id],
    );

    if (existing?.avatar) {
      await deleteReplacedMediaRef({
        churchId,
        previousRef: existing.avatar,
        nextRef: null,
        skipIf: () => isAvatarStillReferenced(existing.avatar!),
      });
    }

    return jsonResponse({ message: 'تم حذف الصورة بنجاح' });
  } catch (error: unknown) {
    console.error('Delete servant avatar error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف صورة الخادم');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
