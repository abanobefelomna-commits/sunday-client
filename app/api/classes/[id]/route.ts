import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  canManageClassPriestsForClass,
  canManageClassStructure,
  canManageClassStructureForClass,
  canViewServantContact,
  isServiceScopedAccess,
} from '@/src/server/access';
import { recordAudit, requestIp } from '@/src/server/audit';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  invalidateAccessContextCache,
  canOpenClassDetails,
  effectiveClassIds,
  hasBroadClassRead,
  jsonResponse,
  notFound,
  forbidden,
  serverError,
  unauthorized,
  badRequest,
  conflict,
} from '@/src/server/middleware';
import { isUuid, requiredText } from '@/src/server/validation';
import { requireSameOrigin } from '@/src/server/security';
import { mediaDescriptorFromMeta, toMediaDescriptor } from '@/src/server/upload';

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الفصل غير صالح');

    const access = await getAccessContext(user);
    // canOpenClassDetails: assigned/led class or administered service only.
    if (!canOpenClassDetails(access, id)) return forbidden();
    const tenantId = requireTenantContext().churchId;

    const cls = await queryOne<{
      id: string;
      name: string;
      grade: string;
      description: string | null;
      academicYear: string | null;
      image: string | null;
      isActive: boolean;
      sortOrder: number;
      leadServantId?: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `SELECT "id", "name", "grade", "description", "academicYear", "image",
              "isActive", "sortOrder", "leadServantId", "createdAt", "updatedAt"
       FROM "classes"
       WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL
       LIMIT 1`,
      [id, tenantId],
    );

    if (!cls || (!cls.isActive && !canManageClassStructure(access))) {
      return notFound('الفصل غير موجود');
    }

    const servants = await query<{
      id: string;
      name: string;
      phone: string;
      email: string | null;
      role: string;
      hasAvatar: boolean;
      avatarUrl: string | null;
      avatarVersion: string | null;
      isClassLeader: boolean;
    }>(
      `SELECT s."id", s."name", s."phone", s."email", s."role"::text AS "role",
              (s."avatar" IS NOT NULL AND s."avatar" <> '') AS "hasAvatar",
              CASE WHEN s."avatar" IS NOT NULL AND s."avatar" <> '' AND s."avatar" NOT LIKE 'data:%' AND s."avatar" NOT LIKE 'r2:%'
                THEN s."avatar" ELSE NULL END AS "avatarUrl",
              FLOOR(EXTRACT(EPOCH FROM s."updatedAt"))::bigint::text AS "avatarVersion",
             (c."leadServantId" = s."id") AS "isClassLeader"
       FROM "servants" s
       JOIN "servants_classes" sc ON sc."servantsId" = s."id"
       JOIN "classes" c ON c."id" = sc."classesId"
       WHERE sc."classesId" = $1
       ORDER BY (s."id" = $2::uuid) DESC NULLS LAST,
               (c."leadServantId" = s."id") DESC,
                s."name" ASC`,
      [id, cls.leadServantId ?? null],
    );

    let leadServant: { id: string; name: string } | null = null;
    if (cls.leadServantId) {
      leadServant = await queryOne<{ id: string; name: string }>(
        `SELECT "id", "name" FROM "servants" WHERE "id" = $1 LIMIT 1`,
        [cls.leadServantId],
      );
    }

    let priests: Array<{ id: string; name: string }> = [];
    try {
      priests = await query<{ id: string; name: string }>(
        `SELECT u."id", u."name"
         FROM "class_priests" cp
         JOIN "users" u ON u."id" = cp."userId"
         WHERE cp."classId" = $1 AND cp."churchId" = $2 AND u."isActive" = true
         ORDER BY u."name" ASC`,
        [id, tenantId],
      );
    } catch {
      // The class page stays usable before migration 015 is applied.
      priests = [];
    }

    const isGeneral = cls.grade === 'general';
    const canViewContact = canViewServantContact(access);
    const visibleServants = servants.map((servant) => {
      const media = mediaDescriptorFromMeta(
        { hasMedia: servant.hasAvatar, externalUrl: servant.avatarUrl, version: servant.avatarVersion },
        `/api/servants/${servant.id}/avatar`,
      );
      return {
        id: servant.id,
        name: servant.name,
        role: servant.role,
        avatar: media.url,
        hasAvatar: media.hasMedia,
        avatarVersion: media.version,
        isClassLeader: servant.isClassLeader,
        ...(canViewContact ? { phone: servant.phone, email: servant.email } : {}),
      };
    });
    let childrenQuery = `SELECT "id", "name", "birthDate", "gender", "parentPhone", "phone",
       ("avatar" IS NOT NULL AND "avatar" <> '') AS "hasAvatar",
       CASE WHEN "avatar" IS NOT NULL AND "avatar" <> '' AND "avatar" NOT LIKE 'data:%' AND "avatar" NOT LIKE 'r2:%'
         THEN "avatar" ELSE NULL END AS "avatarUrl",
       FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint::text AS "avatarVersion"
       FROM "children" WHERE "deletedAt" IS NULL`;
    const childrenParams: unknown[] = [];

    if (isGeneral) {
      // The general group lists every child, which would leak children from
      // classes the current servant cannot read. Scoped users only see the
      // children of their own readable classes; broad-read churches keep the
      // legacy behaviour.
      if ((!access.privileged || isServiceScopedAccess(access)) && !hasBroadClassRead(access)) {
        childrenQuery += ` AND "classId" = ANY($1::uuid[])`;
        childrenParams.push(effectiveClassIds(access));
      }
    } else {
      childrenQuery += ` AND "classId" = $1`;
      childrenParams.push(id);
    }
    childrenQuery += ` ORDER BY "name" ASC`;

    const rawChildren = await query<{
      id: string;
      name: string;
      birthDate: string;
      gender: string;
      parentPhone: string | null;
      phone: string | null;
      hasAvatar: boolean;
      avatarUrl: string | null;
      avatarVersion: string | null;
    }>(childrenQuery, childrenParams);

    const children = rawChildren.map((child) => {
      const media = mediaDescriptorFromMeta(
        { hasMedia: child.hasAvatar, externalUrl: child.avatarUrl, version: child.avatarVersion },
        `/api/children/${child.id}/avatar`,
      );
      return {
        id: child.id,
        name: child.name,
        birthDate: child.birthDate,
        gender: child.gender,
        parentPhone: child.parentPhone,
        phone: child.phone,
        avatar: media.url,
        hasAvatar: media.hasMedia,
        avatarVersion: media.version,
      };
    });

    const classImage = toMediaDescriptor(cls.image, `/api/classes/${cls.id}/image`, cls.updatedAt);

    return jsonResponse({
      ...cls,
      image: classImage.url,
      hasImage: classImage.hasMedia,
      imageVersion: classImage.version,
      leadServant,
      servants: visibleServants,
      priests,
      canManagePriests: canManageClassPriestsForClass(access, id),
      children,
      childrenCount: children.length,
      servantsCount: servants.length,
    });
  } catch (error: unknown) {
    console.error('Get class details error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب تفاصيل الفصل');
  }
}

async function PATCHHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    const access = await getAccessContext(user);
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الفصل غير صالح');
    if (!canManageClassStructureForClass(access, id)) {
      return forbidden('غير مسموح بتعديل فصل من خدمة أخرى');
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return badRequest('بيانات الفصل غير صالحة');
    }

    const hasName = Object.hasOwn(body, 'name');
    const hasDescription = Object.hasOwn(body, 'description');
    const hasIsActive = Object.hasOwn(body, 'isActive');
    const hasSortOrder = Object.hasOwn(body, 'sortOrder');
    const hasLeadServantId = Object.hasOwn(body, 'leadServantId');
    if (!hasName && !hasDescription && !hasIsActive && !hasSortOrder && !hasLeadServantId) {
      return badRequest('لا توجد تغييرات لحفظها');
    }

    const name = hasName ? requiredText(body.name, 'اسم الفصل', 160) : null;
    let description: string | null = null;
    if (hasDescription) {
      if (body.description !== null && typeof body.description !== 'string') {
        return badRequest('الوصف غير صالح');
      }
      if (typeof body.description === 'string' && body.description.length > 500) {
        return badRequest('الوصف أطول من الحد المسموح (500 حرف)');
      }
      description = typeof body.description === 'string' ? body.description.trim() || null : null;
    }
    if (hasIsActive && typeof body.isActive !== 'boolean') {
      return badRequest('حالة الفصل غير صالحة');
    }
    if (
      hasSortOrder &&
      (!Number.isInteger(body.sortOrder) || (body.sortOrder as number) < 0 || (body.sortOrder as number) > 100_000)
    ) {
      return badRequest('ترتيب الفصل غير صالح');
    }

    let leadServantId: string | null = null;
    if (hasLeadServantId) {
      if (body.leadServantId !== null && !isUuid(body.leadServantId)) {
        return badRequest('معرّف قائد الفصل غير صالح');
      }
      leadServantId = typeof body.leadServantId === 'string' ? body.leadServantId : null;
      if (leadServantId) {
        const member = await queryOne<{ id: string; role: string }>(
          `SELECT s."id",
                  s."role"::text AS "role"
           FROM "servants" s
           JOIN "servants_classes" sc ON sc."servantsId" = s."id"
           WHERE s."id" = $1 AND sc."classesId" = $2
           LIMIT 1`,
          [leadServantId, id],
        );
        if (!member) return badRequest('قائد الفصل يجب أن يكون خادمًا معيّنًا لهذا الفصل');
        if (['مسؤول', 'أب كاهن'].includes(member.role)) {
          return badRequest('لا يمكن تعيين مسؤول أو كاهن قائدًا لفصل');
        }
      }
    }

    const tenantId = requireTenantContext().churchId;
    const before = await queryOne<{ id: string; name: string; description: string | null; isActive: boolean; sortOrder: number; leadServantId?: string | null }>(
      `SELECT "id", "name", "description", "isActive", "sortOrder", "leadServantId"
       FROM "classes" WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL
       LIMIT 1`,
      [id, tenantId],
    );
    if (!before) return notFound('الفصل غير موجود');

    let primaryLeadServantId = leadServantId;
    if (hasLeadServantId && leadServantId) {
      const alreadyPrimary = await queryOne<{ id: string }>(
        `SELECT "id" FROM "classes"
         WHERE "leadServantId" = $1 AND "id" <> $2
         LIMIT 1`,
        [leadServantId, id],
      );
      if (alreadyPrimary) primaryLeadServantId = null;
    }

    if (name) {
      const duplicate = await queryOne<{ id: string }>(
        `SELECT "id" FROM "classes"
         WHERE "churchId" = $1 AND "deletedAt" IS NULL
           AND lower(trim("name")) = lower(trim($2)) AND "id" <> $3
         LIMIT 1`,
        [tenantId, name, id],
      );
      if (duplicate) return conflict('يوجد فصل بهذا الاسم بالفعل');
    }

    const updated = await queryOne(
      `UPDATE "classes"
       SET "name" = COALESCE($2, "name"),
           "nameKey" = CASE WHEN $3::boolean THEN lower(trim($2)) ELSE "nameKey" END,
           "description" = CASE WHEN $4::boolean THEN $5 ELSE "description" END,
           "isActive" = COALESCE($6, "isActive"),
           "sortOrder" = COALESCE($7, "sortOrder"),
           "leadServantId" = CASE WHEN $9::boolean THEN $10::uuid ELSE "leadServantId" END,
           "updatedAt" = now()
       WHERE "id" = $1 AND "churchId" = $8 AND "deletedAt" IS NULL
       RETURNING "id", "name", "grade", "description", "academicYear", "image",
                 "isActive", "sortOrder", "leadServantId", "createdAt", "updatedAt"`,
      [
        id,
        name,
        hasName,
        hasDescription,
        description,
        hasIsActive ? body.isActive : null,
        hasSortOrder ? body.sortOrder : null,
        tenantId,
        hasLeadServantId,
        primaryLeadServantId,
      ],
    );
    if (!updated) return notFound('الفصل غير موجود');

    if (hasLeadServantId) {
      if (before.leadServantId && before.leadServantId !== leadServantId) {
        await query(
          `DELETE FROM "class_leaders" WHERE "classId" = $1 AND "servantsId" = $2`,
          [id, before.leadServantId],
        );
      }
      if (leadServantId) {
        await query(
          `INSERT INTO "class_leaders" ("classId", "servantsId", "assignedBy")
           VALUES ($1, $2, $3)
           ON CONFLICT ("classId", "servantsId") DO UPDATE SET "assignedBy" = EXCLUDED."assignedBy"`,
          [id, leadServantId, user.sub],
        );
      }
      const affectedServantIds = [before.leadServantId, leadServantId].filter(
        (value): value is string => typeof value === 'string' && value.length > 0,
      );
      if (affectedServantIds.length > 0) {
        const affectedUsers = await query<{ userId: string | null }>(
          `SELECT "userId" FROM "servants" WHERE "id" = ANY($1::uuid[]) AND "userId" IS NOT NULL`,
          [affectedServantIds],
        );
        for (const row of affectedUsers) {
          if (row.userId) invalidateAccessContextCache(row.userId);
        }
      }
    }
    if (hasIsActive) {
      invalidateAccessContextCache();
    }
    await recordAudit({
      actorId: user.sub,
      action: 'class.update',
      entityType: 'class',
      entityId: id,
      before,
      after: updated,
      ip: requestIp(req),
    });
    return jsonResponse(updated);
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'ValidationError') {
      return badRequest(error.message);
    }
    if (isUniqueViolation(error)) return conflict('يوجد فصل بهذا الاسم بالفعل');
    console.error('Update class error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تحديث الفصل');
  }
}

async function DELETEHandler() {
  return conflict('لا يمكن حذف الفصول؛ أوقف الفصل للحفاظ على السجلات التاريخية');
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);