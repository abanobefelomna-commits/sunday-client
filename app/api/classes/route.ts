import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne, transaction } from '@/src/server/db';
import { ensureDefaultClasses } from '@/src/server/classes';
import { canManageClassStructure, isServiceScopedAccess } from '@/src/server/access';
import { hasServicesSchema, readRequestedServiceKey, resolveRequestedServiceId } from '@/src/server/services';
import { recordAudit, requestIp } from '@/src/server/audit';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  readScopeClassIds,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  serverError,
  unauthorized,
  badRequest,
  forbidden,
  conflict,
} from '@/src/server/middleware';
import { isUuid, requiredText } from '@/src/server/validation';
import { escapeLikePattern } from '@/src/server/sql';
import { mediaDescriptorFromMeta } from '@/src/server/upload';

type ClassRecord = {
  id: string;
  name: string;
  grade: string;
  description: string | null;
  academicYear: string | null;
  image: string | null;
  hasImage?: boolean;
  imageVersion?: string | null;
  isActive: boolean;
  sortOrder: number;
  childrenCount: number;
  servantsCount: number;
  createdAt: Date;
  updatedAt: Date;
};

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

async function GETHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    const canManage = canManageClassStructure(access);
    await ensureDefaultClasses();
    const { searchParams } = new URL(req.url);
    const rawSearch = searchParams.get('search') || searchParams.get('name') || null;
    const search = rawSearch ? escapeLikePattern(rawSearch) : null;
    const grade = searchParams.get('grade') || null;
    const pageValue = Number.parseInt(searchParams.get('page') || '1', 10);
    const limitValue = Number.parseInt(searchParams.get('limit') || '50', 10);
    const page = Number.isFinite(pageValue) ? Math.max(1, pageValue) : 1;
    const limit = Number.isFinite(limitValue) ? Math.max(1, Math.min(100, limitValue)) : 50;
    const offset = (page - 1) * limit;
    const tenantId = requireTenantContext().churchId;
    const includeInactive = canManage && searchParams.get('includeInactive') === 'true';

    const classScope = readScopeClassIds(access);
    if (classScope !== null && classScope.length === 0) {
      return jsonResponse({
        data: [],
        meta: { total: 0, page, limit, totalPages: 0 },
      });
    }

    const rows = await query<{
      id: string;
      name: string;
      grade: string;
      description: string | null;
      academicYear: string | null;
      hasImage: boolean;
      imageUrl: string | null;
      imageVersion: string | null;
      isActive: boolean;
      sortOrder: number;
      childrenCount: number;
      servantsCount: number;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `SELECT
         c."id",
         c."name",
         c."grade",
         c."description",
         c."academicYear",
         (c."image" IS NOT NULL AND c."image" <> '') AS "hasImage",
         CASE WHEN c."image" IS NOT NULL AND c."image" <> '' AND c."image" NOT LIKE 'data:%'
           THEN c."image" ELSE NULL END AS "imageUrl",
         FLOOR(EXTRACT(EPOCH FROM c."updatedAt"))::bigint::text AS "imageVersion",
         c."isActive",
         c."sortOrder",
         c."createdAt",
         c."updatedAt",
         CASE WHEN c."grade"::text = 'general' AND $8::boolean
           THEN (SELECT COUNT(*)::int FROM "children" WHERE "deletedAt" IS NULL)
           ELSE COUNT(DISTINCT ch."id")::int
         END AS "childrenCount",
         COUNT(DISTINCT sc."servantsId")::int AS "servantsCount"
       FROM "classes" c
       LEFT JOIN "children" ch ON ch."classId" = c."id" AND ch."deletedAt" IS NULL
       LEFT JOIN "servants_classes" sc ON sc."classesId" = c."id"
       WHERE c."churchId" = $1
         AND c."deletedAt" IS NULL
         AND ($2::text IS NULL OR c."name" ILIKE '%' || $2 || '%' ESCAPE '\\')
         AND ($3::text IS NULL OR c."grade"::text = $3)
         AND ($4::boolean OR c."isActive" = true)
         AND ($7::uuid[] IS NULL OR c."id" = ANY($7::uuid[]))
       GROUP BY c."id"
       ORDER BY c."sortOrder" ASC, c."createdAt" ASC, c."id" ASC
       LIMIT $5 OFFSET $6`,
      [tenantId, search, grade, includeInactive, limit, offset, classScope, classScope === null],
    );

    const data: ClassRecord[] = rows.map((row) => {
      const media = mediaDescriptorFromMeta(
        { hasMedia: row.hasImage, externalUrl: row.imageUrl, version: row.imageVersion },
        `/api/classes/${row.id}/image`,
      );
      return {
        id: row.id,
        name: row.name,
        grade: row.grade,
        description: row.description,
        academicYear: row.academicYear,
        image: media.url,
        hasImage: media.hasMedia,
        imageVersion: media.version,
        isActive: row.isActive,
        sortOrder: row.sortOrder,
        childrenCount: row.childrenCount,
        servantsCount: row.servantsCount,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM "classes" c
       WHERE c."churchId" = $1 AND c."deletedAt" IS NULL
         AND ($2::text IS NULL OR c."name" ILIKE '%' || $2 || '%' ESCAPE '\\')
         AND ($3::text IS NULL OR c."grade"::text = $3)
         AND ($4::boolean OR c."isActive" = true)
         AND ($5::uuid[] IS NULL OR c."id" = ANY($5::uuid[]))`,
      [tenantId, search, grade, includeInactive, classScope],
    );

    const total = countRow?.total || 0;

    return jsonResponse({
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error: unknown) {
    console.error('Get classes error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب الفصول');
  }
}

async function POSTHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (!canManageClassStructure(access)) return forbidden();

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return badRequest('بيانات الفصل غير صالحة');
    }
    const name = requiredText(body.name, 'اسم الفصل', 160);
    const description =
      body.description === undefined || body.description === null
        ? null
        : requiredText(body.description, 'الوصف', 500);
    const tenantId = requireTenantContext().churchId;

    const servicesSchemaPresent = await hasServicesSchema();
    const adminServiceIds = access.adminServiceIds ?? [];
    let resolvedServiceId: string | null = null;
    if (servicesSchemaPresent) {
      const rawServiceId = typeof body.serviceId === 'string' && body.serviceId.trim() ? body.serviceId.trim() : null;
      const rawServiceKey = typeof body.serviceKey === 'string' && body.serviceKey.trim()
        ? body.serviceKey.trim()
        : readRequestedServiceKey(req);

      if (rawServiceId) {
        if (!isUuid(rawServiceId)) return badRequest('معرّف الخدمة غير صالح');
        const svcRow = await queryOne<{ id: string }>(
          `SELECT "id" FROM "services" WHERE "id" = $1 AND "churchId" = $2 AND "isActive" = true LIMIT 1`,
          [rawServiceId, tenantId],
        );
        if (!svcRow) return badRequest('الخدمة المختارة غير متاحة');
        if (access.serviceScoped && !access.allServices && !adminServiceIds.includes(svcRow.id)) {
          return forbidden('لا يمكنك إنشاء فصل خارج خدماتك');
        }
        resolvedServiceId = svcRow.id;
      } else if (rawServiceKey) {
        const selection = resolveRequestedServiceId(access, rawServiceKey);
        if (!selection.ok) {
          return selection.code === 'SERVICE_NOT_ALLOWED'
            ? forbidden('لا يمكنك إنشاء فصل خارج خدماتك')
            : badRequest('الخدمة المختارة غير متاحة');
        }
        if (selection.serviceId) {
          if (access.serviceScoped && !access.allServices && !adminServiceIds.includes(selection.serviceId)) {
            return forbidden('لا يمكنك إنشاء فصل خارج خدماتك');
          }
          resolvedServiceId = selection.serviceId;
        }
      }

      if (!resolvedServiceId) {
        if (access.serviceScoped && !access.allServices) {
          if (adminServiceIds.length === 1) {
            resolvedServiceId = adminServiceIds[0];
          } else if (adminServiceIds.length === 0) {
            return forbidden('لا يمكنك إنشاء فصل خارج خدماتك');
          } else {
            return badRequest('يرجى اختيار الخدمة التي ينتمي إليها الفصل');
          }
        } else {
          const defaultSvc = await queryOne<{ id: string }>(
            `SELECT "id" FROM "services" WHERE "churchId" = $1 AND "key" = 'sunday_school' AND "isActive" = true LIMIT 1`,
            [tenantId],
          );
          resolvedServiceId = defaultSvc?.id ?? null;
        }
      }
    }

    const duplicate = await queryOne<{ id: string }>(
      `SELECT "id" FROM "classes"
       WHERE "churchId" = $1 AND "deletedAt" IS NULL AND lower(trim("name")) = lower(trim($2))
       LIMIT 1`,
      [tenantId, name],
    );
    if (duplicate) return conflict('يوجد فصل بهذا الاسم بالفعل');

    const created = servicesSchemaPresent
      ? await queryOne<ClassRecord>(
          `INSERT INTO "classes"
             ("id", "churchId", "name", "nameKey", "grade", "description", "academicYear",
              "isActive", "sortOrder", "serviceId", "createdAt", "updatedAt")
           SELECT uuid_generate_v4(), $1, $2, lower(trim($2)), 'custom-' || replace(uuid_generate_v4()::text, '-', ''),
                  $3, 'عام', true, COALESCE(MAX("sortOrder"), 0) + 1, $4, now(), now()
           FROM "classes"
           WHERE "churchId" = $1 AND "deletedAt" IS NULL
           RETURNING "id", "name", "grade", "description", "academicYear", "image",
                     "isActive", "sortOrder", 0::int AS "childrenCount", 0::int AS "servantsCount",
                     "createdAt", "updatedAt"`,
          [tenantId, name, description, resolvedServiceId],
        )
      : await queryOne<ClassRecord>(
          `INSERT INTO "classes"
             ("id", "churchId", "name", "nameKey", "grade", "description", "academicYear",
              "isActive", "sortOrder", "createdAt", "updatedAt")
           SELECT uuid_generate_v4(), $1, $2, lower(trim($2)), 'custom-' || replace(uuid_generate_v4()::text, '-', ''),
                  $3, 'عام', true, COALESCE(MAX("sortOrder"), 0) + 1, now(), now()
           FROM "classes"
           WHERE "churchId" = $1 AND "deletedAt" IS NULL
           RETURNING "id", "name", "grade", "description", "academicYear", "image",
                     "isActive", "sortOrder", 0::int AS "childrenCount", 0::int AS "servantsCount",
                     "createdAt", "updatedAt"`,
          [tenantId, name, description],
        );
    if (!created) return serverError('تعذر إنشاء الفصل');

    await recordAudit({
      actorId: user.sub,
      action: 'class.create',
      entityType: 'class',
      entityId: created.id,
      after: { name: created.name, description: created.description, sortOrder: created.sortOrder },
      ip: requestIp(req),
    });
    return jsonResponse(created, 201);
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'ValidationError') {
      return badRequest(error.message);
    }
    if (isUniqueViolation(error)) return conflict('يوجد فصل بهذا الاسم بالفعل');
    console.error('Create class error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر إنشاء الفصل');
  }
}

async function PATCHHandler(req: Request) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    if (!canManageClassStructure(access)) return forbidden();
    // Reordering takes the whole church class list; a scoped administrator
    // only sees their own services, so the full-list contract cannot hold.
    if (isServiceScopedAccess(access)) {
      return forbidden('ترتيب الفصول غير متاح لمسؤول خدمة في كنيسة متعددة الخدمات');
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return badRequest('بيانات ترتيب الفصول غير صالحة');
    }
    if (!Array.isArray(body.order) || !body.order.every(isUuid)) {
      return badRequest('ترتيب الفصول غير صالح');
    }
    const ids = body.order as string[];
    if (new Set(ids).size !== ids.length) return badRequest('لا يمكن تكرار الفصل في الترتيب');

    const tenantId = requireTenantContext().churchId;
    const current = await query<{ id: string }>(
      `SELECT "id" FROM "classes" WHERE "churchId" = $1 AND "deletedAt" IS NULL`,
      [tenantId],
    );
    if (current.length !== ids.length || current.some((item) => !ids.includes(item.id))) {
      return badRequest('أعد تحميل قائمة الفصول قبل تغيير الترتيب');
    }

    await transaction(
      ids.map((id, index) => ({
        text: `UPDATE "classes" SET "sortOrder" = $1, "updatedAt" = now()
               WHERE "id" = $2 AND "churchId" = $3 AND "deletedAt" IS NULL`,
        params: [index + 1, id, tenantId],
      })),
    );
    await recordAudit({
      actorId: user.sub,
      action: 'class.reorder',
      entityType: 'class',
      after: { ids },
      ip: requestIp(req),
    });
    return jsonResponse({ message: 'تم تحديث ترتيب الفصول' });
  } catch (error: unknown) {
    console.error('Reorder classes error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحديث ترتيب الفصول');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
export const PATCH = withTenant(PATCHHandler);
