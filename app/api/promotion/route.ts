import { withTenant } from '@/src/server/tenant/route';
import { query, transaction } from '@/src/server/db';
import { requireTenantContext } from '@/src/server/tenant/context';
import { canManagePromotions, readScopeClassIds } from '@/src/server/access';
import { recordAudit, requestIp } from '@/src/server/audit';
import {
  getAuthUser,
  getAccessContext,
  forbiddenServiceSelection,
  jsonResponse,
  unauthorized,
  forbidden,
  badRequest,
  notFound,
  serverError,
} from '@/src/server/middleware';
import { isUuid } from '@/src/server/validation';
import { isFinalServiceGrade } from '@/src/server/class-defaults';

type PromotionInput = { childId: string; toClassId: string | null; finished: boolean };

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    const canManage = canManagePromotions(access);
    const classScope = readScopeClassIds(access);

    const tenantId = requireTenantContext().churchId;
    const { searchParams } = new URL(req.url);
    const classId = isUuid(searchParams.get('classId')) ? searchParams.get('classId') : null;
    const history = searchParams.get('history') === 'true';
    const academicYear = searchParams.get('academicYear')?.trim().slice(0, 20) || null;
    const childId = isUuid(searchParams.get('childId')) ? searchParams.get('childId') : null;

    if (classScope?.length === 0) {
      return jsonResponse({ classes: [], children: [], history: [], canManage });
    }

    const classes = await query<{
      id: string;
      name: string;
      grade: string;
      academicYear: string | null;
      sortOrder: number;
    }>(
      `SELECT "id", "name", "grade", "academicYear", "sortOrder"
       FROM "classes"
       WHERE "churchId" = $1 AND "deletedAt" IS NULL
         AND ($2::uuid[] IS NULL OR "id" = ANY($2::uuid[]))
       ORDER BY "sortOrder" ASC, "createdAt" ASC`,
      [tenantId, classScope],
    );

    if (classId && !classes.some((item) => item.id === classId)) {
      return forbidden('غير مسموح بعرض بيانات هذا الفصل');
    }

    let children: Array<{
      id: string;
      name: string;
      birthDate: string;
      classId: string | null;
      className: string | null;
    }> = [];

    if (classId) {
      children = await query(
        `SELECT ch."id", ch."name", ch."birthDate"::text AS "birthDate",
                ch."classId", c."name" AS "className"
         FROM "children" ch
         LEFT JOIN "classes" c ON c."id" = ch."classId"
         WHERE ch."deletedAt" IS NULL
           AND ch."classId" = $1
           AND ($2::uuid[] IS NULL OR ch."classId" = ANY($2::uuid[]))
         ORDER BY ch."name" ASC`,
        [classId, classScope],
      );
    }

    const promotionHistory = history
      ? await query<{
          id: string;
          childId: string;
          childName: string;
          fromClassId: string | null;
          fromClassName: string | null;
          toClassId: string | null;
          toClassName: string | null;
          academicYear: string;
          promotedBy: string | null;
          promotedByName: string | null;
          promotedAt: Date;
        }>(
          `SELECT p."id", p."childId", ch."name" AS "childName",
                  p."fromClassId", fc."name" AS "fromClassName",
                  p."toClassId", tc."name" AS "toClassName",
                  p."academicYear", p."promotedBy", u."name" AS "promotedByName",
                  p."promotedAt"
           FROM "class_promotions" p
           JOIN "children" ch ON ch."id" = p."childId"
           LEFT JOIN "classes" fc ON fc."id" = p."fromClassId"
           LEFT JOIN "classes" tc ON tc."id" = p."toClassId"
           LEFT JOIN "users" u ON u."id" = p."promotedBy"
           WHERE ($1::text IS NULL OR p."academicYear" = $1)
             AND ($2::uuid IS NULL OR p."childId" = $2)
             AND ($3::uuid[] IS NULL OR
                  (p."fromClassId" IS NULL OR p."fromClassId" = ANY($3::uuid[])) AND
                  (p."toClassId" IS NULL OR p."toClassId" = ANY($3::uuid[])))
           ORDER BY p."promotedAt" DESC
           LIMIT 500`,
          [academicYear, childId, classScope],
        )
      : [];

    return jsonResponse({
      classes,
      children,
      history: promotionHistory,
      canManage,
    });
  } catch (error: unknown) {
    console.error('Get promotions error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب بيانات الترقية');
  }
}

async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    if (!canManagePromotions(access)) {
      return forbidden('إدارة الترقية متاحة للمسؤول والكاهن والمسؤولين المصرح لهم فقط');
    }
    const classScope = readScopeClassIds(access);
    if (classScope?.length === 0) {
      return forbidden('لا توجد فصول مصرح بها للترقية');
    }

    let body: { academicYear?: unknown; promotions?: unknown };
    try {
      body = await req.json();
    } catch {
      return badRequest('بيانات الترقية غير صالحة');
    }

    const academicYear =
      typeof body.academicYear === 'string' ? body.academicYear.trim().slice(0, 20) : '';
    if (!academicYear) return badRequest('العام الدراسي مطلوب');
    if (!Array.isArray(body.promotions) || body.promotions.length === 0) {
      return badRequest('اختر طفلًا واحدًا على الأقل للترقية');
    }
    if (body.promotions.length > 500) {
      return badRequest('لا يمكن ترقية أكثر من 500 طفل في عملية واحدة');
    }

    const promotions: PromotionInput[] = [];
    const seenChildren = new Set<string>();
    for (const entry of body.promotions) {
      if (typeof entry !== 'object' || entry === null) {
        return badRequest('بيانات أحد الأطفال غير صالحة');
      }
      const raw = entry as { childId?: unknown; toClassId?: unknown; finished?: unknown };
      if (!isUuid(raw.childId)) {
        return badRequest('بيانات أحد الأطفال غير صالحة');
      }
      const hasDestination = isUuid(raw.toClassId);
      const wantsFinished = raw.toClassId === null || raw.finished === true;
      if (!hasDestination && !wantsFinished) {
        return badRequest('بيانات أحد الأطفال غير صالحة');
      }
      const childId = raw.childId;
      if (seenChildren.has(childId)) {
        return badRequest('لا يمكن تكرار نفس الطفل في عملية الترقية');
      }
      seenChildren.add(childId);
      promotions.push({
        childId,
        toClassId: hasDestination ? (raw.toClassId as string) : null,
        finished: !hasDestination,
      });
    }

    const tenantId = requireTenantContext().churchId;
    const childIds = promotions.map((item) => item.childId);
    const toClassIds = [
      ...new Set(
        promotions
          .map((item) => item.toClassId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const children = await query<{ id: string; name: string; classId: string | null }>(
      `SELECT "id", "name", "classId"
       FROM "children"
       WHERE "id" = ANY($1::uuid[]) AND "deletedAt" IS NULL`,
      [childIds],
    );
    const childMap = new Map(children.map((child) => [child.id, child]));
    if (children.length !== childIds.length) {
      return notFound('أحد الأطفال غير موجود');
    }

    const validClasses = await query<{ id: string }>(
      `SELECT "id" FROM "classes"
       WHERE "id" = ANY($1::uuid[]) AND "churchId" = $2 AND "deletedAt" IS NULL
         AND ($3::uuid[] IS NULL OR "id" = ANY($3::uuid[]))`,
      [toClassIds, tenantId, classScope],
    );
    if (validClasses.length !== toClassIds.length) {
      return badRequest('أحد الفصول المستقبلة غير صالح');
    }

    // "Finished service" is only valid from the last class of a service, and
    // the source class is read from the database so the client cannot claim it.
    const sourceClassIds = [
      ...new Set(
        children
          .map((child) => child.classId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const sourceClasses = sourceClassIds.length
      ? await query<{ id: string; grade: string }>(
          `SELECT "id", "grade"::text AS "grade" FROM "classes"
           WHERE "id" = ANY($1::uuid[]) AND "churchId" = $2`,
          [sourceClassIds, tenantId],
        )
      : [];
    const sourceGradeById = new Map(sourceClasses.map((item) => [item.id, item.grade]));

    for (const promotion of promotions) {
      const child = childMap.get(promotion.childId);
      if (!child) return notFound('أحد الأطفال غير موجود');

      if (promotion.toClassId === null) {
        if (classScope !== null && (!child.classId || !classScope.includes(child.classId))) {
          return forbidden('غير مسموح بترقية أطفال خارج فصولك');
        }
        if (!isFinalServiceGrade(sourceGradeById.get(child.classId ?? ''))) {
          return badRequest('إنهاء الخدمة متاح فقط من الصف الأخير في الخدمة (الثالث الإعدادي أو الثالث الثانوي)');
        }
        continue;
      }

      if (
        classScope !== null &&
        (!child.classId ||
          !classScope.includes(child.classId) ||
          !classScope.includes(promotion.toClassId))
      ) {
        return forbidden('غير مسموح بترقية أطفال خارج فصولك');
      }
      if (child.classId === promotion.toClassId) {
        return badRequest('لا يمكن ترقية الطفل إلى نفس الفصل');
      }
    }

    const statements = promotions.flatMap((promotion) => {
      const child = childMap.get(promotion.childId);
      return [
        {
          text: `UPDATE "children"
                 SET "classId" = $1, "updatedAt" = now()
                 WHERE "id" = $2 AND "deletedAt" IS NULL`,
          params: [promotion.toClassId, promotion.childId],
        },
        {
          text: `INSERT INTO "class_promotions"
                   ("id", "childId", "fromClassId", "toClassId", "academicYear",
                    "promotedBy", "promotedAt", "createdAt")
                 VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, now(), now())`,
          params: [
            promotion.childId,
            child?.classId ?? null,
            promotion.toClassId,
            academicYear,
            auth.sub,
          ],
        },
      ];
    });

    await transaction(statements);

    await recordAudit({
      actorId: auth.sub,
      action: 'children.promote',
      entityType: 'class_promotion',
      after: { academicYear, count: promotions.length },
      ip: requestIp(req),
    });

    return jsonResponse({
      message: `تمت ترقية ${promotions.length} طفلًا بنجاح`,
      promoted: promotions.length,
      academicYear,
    });
  } catch (error: unknown) {
    console.error('Promote children error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تنفيذ الترقية');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
