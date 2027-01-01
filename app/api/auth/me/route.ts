import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { queryOne } from '@/src/server/db';
import { getAccessContext, getAuthUser, jsonResponse, unauthorized } from '@/src/server/middleware';
import { userLocaleColumnAvailable } from '@/src/server/user-locale';
import { mediaDescriptorFromMeta } from '@/src/server/upload';

async function GETHandler(req: Request) {
  const auth = await getAuthUser(req);
  if (!auth) {
    return unauthorized('لازم تسجّل الدخول الأول');
  }

  const [hasLocale, access] = await Promise.all([
    userLocaleColumnAvailable(),
    getAccessContext(auth),
  ]);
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
    [auth.sub],
  );

  if (!user) {
    return unauthorized('المستخدم غير موجود');
  }

  // Identity always comes from the tenant this request was resolved in, never
  // from client-supplied data. The same account id can exist in two churches,
  // so the church payload is re-derived on every refresh.
  const tenant = requireTenantContext();
  const avatarMeta = mediaDescriptorFromMeta(
    { hasMedia: user.hasAvatar, externalUrl: user.avatarUrl, version: user.avatarVersion },
    `/api/users/${user.id}/avatar`,
  );
  const { hasAvatar: _h, avatarUrl: _u, avatarVersion: _v, ...restUser } = user;
  void _h;
  void _u;
  void _v;

  return jsonResponse({
    ...restUser,
    // The identity the session acts under (the chosen role), so client-side
    // privilege checks never keep the stored role of a different role.
    role: access.role,
    activeRole: access.actingRole ?? null,
    availableRoles: access.availableRoles ?? [],
    avatar: avatarMeta.url,
    hasAvatar: avatarMeta.hasMedia,
    avatarVersion: avatarMeta.version,
    servantRole: access.servantRole,
    servantId: access.servantId,
    classIds: access.classIds,
    ledClassIds: access.ledClassIds ?? [],
    permissions: access.permissions,
    // Every account in a multi-service church sees the services it may use;
    // a priest sees all of them and may narrow to one.
    services: access.serviceScoped ? (access.availableServices ?? []) : [],
    canViewAllServices: access.allServices === true,
    selectedServiceKey: access.selectedServiceKey ?? null,
    church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
  });
}

export const GET = withTenant(GETHandler);
