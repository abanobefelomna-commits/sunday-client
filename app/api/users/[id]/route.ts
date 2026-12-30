import { withTenant } from '@/src/server/tenant/route';
import { queryOne } from '@/src/server/db';
import {
  getAuthUser,
  getAccessContext,
  invalidateAccessContextCache,
  jsonResponse,
  notFound,
  conflict,
  badRequest,
  serverError,
  unauthorized,
  forbidden,
} from '@/src/server/middleware';
import { syncServantFromUser } from '@/src/server/servants';
import { isUuid } from '@/src/server/validation';
import { upsertUserMembership } from '@/src/server/platform/memberships';
import { requireTenantContext } from '@/src/server/tenant/context';
import { userLocaleColumnAvailable } from '@/src/server/user-locale';
import { canViewServantContact } from '@/src/server/access';
import { mediaDescriptorFromMeta } from '@/src/server/upload';
import { normalizePhone } from '@/app/lib/phone';

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const { id } = await params;
    if (!isUuid(id)) return notFound('المستخدم غير موجود');

    const isSelf = auth.sub === id;
    let canViewContact = true;
    if (!isSelf) {
      const access = await getAccessContext(auth);
      const allowed =
        access.privileged ||
        access.permissions.includes('users.read') ||
        access.permissions.includes('servants.read');
      if (!allowed) return forbidden('غير مسموح بعرض بيانات مستخدم آخر');
      canViewContact = canViewServantContact(access);
    }

    const hasLocale = await userLocaleColumnAvailable();
    const user = await queryOne<{
      id: string;
      name: string;
      email: string;
      phone: string;
      role: string;
      grades: string[];
      hasAvatar: boolean;
      avatarUrl: string | null;
      avatarVersion: string | null;
      createdAt: Date;
      updatedAt: Date;
      locale?: 'ar' | 'en' | null;
    }>(
      `SELECT "id", "name", "email", "phone", "role", "grades",
              ("avatar" IS NOT NULL AND "avatar" <> '') AS "hasAvatar",
              CASE WHEN "avatar" IS NOT NULL AND "avatar" <> '' AND "avatar" NOT LIKE 'data:%' AND "avatar" NOT LIKE 'r2:%'
                THEN "avatar" ELSE NULL END AS "avatarUrl",
              FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint::text AS "avatarVersion",
              "createdAt", "updatedAt"${hasLocale ? ', "locale"' : ''}
       FROM "users" WHERE "id" = $1 LIMIT 1`,
      [id],
    );

    if (!user) return notFound('المستخدم غير موجود');

    const avatarMeta = mediaDescriptorFromMeta(
      { hasMedia: user.hasAvatar, externalUrl: user.avatarUrl, version: user.avatarVersion },
      `/api/users/${user.id}/avatar`,
    );
    const { hasAvatar: _h, avatarUrl: _u, avatarVersion: _v, ...restUser } = user;
    void _h;
    void _u;
    void _v;
    const responseUser = {
      ...restUser,
      avatar: avatarMeta.url,
      hasAvatar: avatarMeta.hasMedia,
      avatarVersion: avatarMeta.version,
    };

    // Contact details are private to the owner, administration, and servant
    // managers. Other readers still get the public profile fields.
    if (!canViewContact) {
      return jsonResponse({ ...responseUser, phone: null, email: null });
    }

    return jsonResponse(responseUser);
  } catch (error) {
    console.error('Get user error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر جلب بيانات المستخدم');
  }
}

async function PATCHHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    const { id } = await params;

    if (!auth) return unauthorized();
    if (!isUuid(id)) return notFound('المستخدم غير موجود');

    const isSelf = auth.sub === id;
    const access = await getAccessContext(auth);
    const canManage = access.privileged || access.permissions.includes('users.write');
    if (!isSelf && !canManage) {
      return forbidden('غير مسموح بتعديل بيانات مستخدم آخر');
    }

    const body = await req.json();
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 160) : null;
    const phone = typeof body.phone === 'string'
      ? normalizePhone(body.phone) ?? body.phone.trim().slice(0, 30)
      : null;
    const rawGrades = body.grades;
    const hasLocale = await userLocaleColumnAvailable();
    const localeValue = body.locale;
    if (localeValue !== undefined && localeValue !== 'ar' && localeValue !== 'en') {
      return badRequest('لغة التطبيق غير مدعومة');
    }
    if (localeValue !== undefined && !isSelf) {
      return forbidden('يمكنك تغيير لغة حسابك فقط');
    }
    if (localeValue !== undefined && !hasLocale) {
      return jsonResponse(
        { message: 'حفظ لغة الحساب يتطلب تحديث قاعدة بيانات الكنيسة', code: 'USER_LOCALE_MIGRATION_REQUIRED' },
        503,
      );
    }

    if (name !== null && name.length === 0) {
      return badRequest('الاسم مطلوب');
    }

    let grades: string[] | null = null;
    if (rawGrades !== undefined) {
      if (!canManage) {
        return forbidden('تعديل الفصول يحتاج صلاحية إدارة المستخدمين');
      }
      if (!Array.isArray(rawGrades) || rawGrades.some((value) => typeof value !== 'string')) {
        return badRequest('قائمة الفصول غير صالحة');
      }
      grades = rawGrades as string[];
    }

    const existingUser = await queryOne<{ id: string; email: string; role: string; avatar: string | null }>(
      `SELECT "id", "email", "role", "avatar" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [id],
    );

    if (!existingUser) return notFound('المستخدم غير موجود');

    if (phone) {
      const phoneTaken = await queryOne<{ id: string }>(
        `SELECT "id" FROM "users" WHERE "phone" = $1 AND "id" != $2 LIMIT 1`,
        [phone, id],
      );
      if (phoneTaken) return conflict('رقم التليفون مستخدم بالفعل بحساب آخر');
    }

    const updatedUser = await queryOne<{
      id: string;
      name: string;
      email: string;
      phone: string;
      role: string;
      grades: string[];
      avatar: string | null;
      isActive: boolean;
      createdAt: Date;
      updatedAt: Date;
      locale?: 'ar' | 'en' | null;
    }>(
      `UPDATE "users"
       SET "name" = COALESCE($1, "name"),
           "phone" = COALESCE($2, "phone"),
           "grades" = COALESCE($3::users_grades_enum[], "grades"),
           ${hasLocale ? '"locale" = COALESCE($5, "locale"),' : ''}
           "updatedAt" = now()
       WHERE "id" = $4
       RETURNING "id", "name", "email", "phone", "role", "grades", "avatar", "isActive", "createdAt", "updatedAt"${hasLocale ? ', "locale"' : ''}`,
      hasLocale
        ? [name || null, phone || null, grades, id, localeValue ?? null]
        : [name || null, phone || null, grades, id],
    );

    if (!updatedUser) return serverError('تعذر تحديث البيانات');

    await syncServantFromUser({
      userId: updatedUser.id,
      name: updatedUser.name,
      phone: updatedUser.phone,
      email: updatedUser.email,
      role: updatedUser.role,
      avatar: updatedUser.avatar,
      grades: grades !== null ? grades : undefined,
    });

    const tenant = requireTenantContext();
    await upsertUserMembership({
      churchId: tenant.churchId,
      userId: updatedUser.id,
      email: updatedUser.email,
      phone: updatedUser.phone,
      isActive: updatedUser.isActive !== false,
    }).catch((err) => console.warn('[users/PATCH] membership sync skipped:', err));

    invalidateAccessContextCache(updatedUser.id);

    const updatedAvatarMeta = mediaDescriptorFromMeta(
      {
        hasMedia: Boolean(updatedUser.avatar),
        externalUrl:
          updatedUser.avatar &&
          !updatedUser.avatar.startsWith('data:') &&
          !updatedUser.avatar.startsWith('r2:')
            ? updatedUser.avatar
            : null,
        version: updatedUser.updatedAt,
      },
      `/api/users/${updatedUser.id}/avatar`,
    );
    return jsonResponse({
      ...updatedUser,
      avatar: updatedAvatarMeta.url,
      hasAvatar: updatedAvatarMeta.hasMedia,
      avatarVersion: updatedAvatarMeta.version,
    });
  } catch (error) {
    console.error('Update profile error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('حدث خطأ أثناء تعديل البيانات');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
