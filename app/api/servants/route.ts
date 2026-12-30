import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { ensureDefaultClasses } from '@/src/server/classes';
import { requireTenantContext } from '@/src/server/tenant/context';
import { escapeLikePattern } from '@/src/server/sql';
import {
  getAuthUser,
  getAccessContext,
  canAssignServantRole,
  isClassLeaderAccess,
  forbiddenServiceSelection,
  jsonResponse,
  badRequest,
  serverError,
  unauthorized,
  forbidden,
} from '@/src/server/middleware';
import {
  isPrivilegedServantRole,
  normalizeServantRole,
  reconcileServantLeadership,
  servantDirectoryServiceClause,
  servantRoleLabel,
} from '@/src/server/servants';
import {
  isGeneralServiceGrade,
  parseServiceSelection,
  resolveServiceSelection,
  type ServiceClass,
  type ServiceSelectionError,
} from '@/src/server/service-places';
import { isUuid } from '@/src/server/validation';
import { canManagePrivilegedServants, canViewServantContact } from '@/src/server/access';
import { hasServicesSchema } from '@/src/server/services';
import { mediaDescriptorFromMeta } from '@/src/server/upload';
function serviceSelectionMessage(error: ServiceSelectionError): { status: 400 | 403; message: string } {
  switch (error) {
    case 'leader_scope':
      return { status: 403, message: 'غير مسموح بإضافة خادم خارج فصلك' };
    case 'general_not_allowed':
      return { status: 400, message: 'قائد الفصل يُعيَّن لفصل ابتدائي واحد فقط' };
    case 'leader_requires_single_class':
      return { status: 400, message: 'قائد الفصل يجب أن يكون مسؤولًا عن فصل واحد فقط' };
    case 'empty_selection':
      return { status: 400, message: 'اختر فصلًا واحدًا على الأقل أو الفكرة العامة' };
    case 'inactive_class':
      return { status: 400, message: 'أحد الفصول المختارة غير مفعّل' };
    case 'unknown_class':
    case 'invalid_class_ids':
    default:
      return { status: 400, message: 'أحد أماكن الخدمة المختارة غير صالح' };
  }
}

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    const { searchParams } = new URL(req.url);
    const rawSearch = searchParams.get('search') || searchParams.get('name') || null;
    const search = rawSearch ? escapeLikePattern(rawSearch) : null;
    const role = searchParams.get('role') || null;
    const canViewContact = canViewServantContact(access);
    // Phone search reveals whether a contact belongs to someone in the church.
    // It is only honoured for accounts allowed to see contact details.
    const rawPhone = canViewContact ? searchParams.get('phone') || null : null;
    const phone = rawPhone ? escapeLikePattern(rawPhone) : null;
    const contactColumns = canViewContact
      ? 's."phone", s."email"'
      : 'NULL::text AS "phone", NULL::text AS "email"';
    const rawClassId = searchParams.get('classId');
    if (rawClassId && !isUuid(rawClassId)) return badRequest('معرّف الفصل غير صالح');
    const classId = rawClassId || null;
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.max(1, Math.min(100, parseInt(searchParams.get('limit') || '50', 10)));
    const offset = (page - 1) * limit;

    // A service-scoped administrator only sees servants of the services they
    // administer. The directory remains church-wide for everyone else.
    const serviceFilterIds =
      access.privileged &&
      access.serviceScoped &&
      !access.allServices &&
      (access.adminServiceIds ?? []).length > 0
        ? access.adminServiceIds
        : null;

    // Tenants that have not applied the services migration (023) must keep
    // working. PostgreSQL resolves every relation while planning the statement,
    // even when the branch would not be evaluated, so the service predicate is
    // omitted entirely when the schema is absent.
    const serviceFilterClause = servantDirectoryServiceClause(
      serviceFilterIds ? await hasServicesSchema() : false,
    );

    // Every registered member of the church can browse the servant directory.
    // Contact details are removed below unless the account may view them.
    // Never fetch base64 avatar blobs inside list queries; use EXISTS instead
    // of deduplicating wide rows and use a window count to avoid a second round trip.
    const servants = await query<{
      id: string;
      name: string;
      phone: string;
      email: string | null;
      role: string;
      hasAvatar: boolean;
      avatarUrl: string | null;
      avatarVersion: string | null;
      createdAt: Date;
      updatedAt: Date;
      totalCount: number;
    }>(
      `SELECT
         s."id",
         s."name",
         ${contactColumns},
         s."role",
         (s."avatar" IS NOT NULL AND s."avatar" <> '') AS "hasAvatar",
         CASE WHEN s."avatar" IS NOT NULL AND s."avatar" <> '' AND s."avatar" NOT LIKE 'data:%' AND s."avatar" NOT LIKE 'r2:%'
           THEN s."avatar" ELSE NULL END AS "avatarUrl",
         FLOOR(EXTRACT(EPOCH FROM s."updatedAt"))::bigint::text AS "avatarVersion",
         s."createdAt",
         s."updatedAt",
         COUNT(*) OVER()::int AS "totalCount"
       FROM "servants" s
       WHERE ($1::text IS NULL OR s."name" ILIKE '%' || $1 || '%' ESCAPE '\\')
         AND ($2::text IS NULL OR s."role"::text = $2)
         AND ($3::text IS NULL OR s."phone" ILIKE '%' || $3 || '%' ESCAPE '\\')
         AND ($4::uuid IS NULL OR EXISTS (
           SELECT 1 FROM "servants_classes" sc
           WHERE sc."servantsId" = s."id" AND sc."classesId" = $4
         ))
         ${serviceFilterClause}
       ORDER BY s."createdAt" DESC, s."id" DESC
       LIMIT $6 OFFSET $7`,
      [search, role, phone, classId, serviceFilterIds, limit, offset],
    );

    const total = servants[0]?.totalCount ?? 0;

    // Attach classes to each servant
    const servantIds = servants.map((s) => s.id);
    const classesMap: Record<string, Array<{ id: string; name: string; grade: string; isClassLeader: boolean }>> = {};

    const [classRows, transferRows] = servantIds.length > 0
      ? await Promise.all([
      query<{
        servantId: string;
        classId: string;
        className: string;
        classGrade: string;
        isClassLeader: boolean;
      }>(
        `SELECT
           sc."servantsId" AS "servantId",
           c."id" AS "classId",
           c."name" AS "className",
           c."grade" AS "classGrade",
           (c."leadServantId" = sc."servantsId") AS "isClassLeader"
         FROM "servants_classes" sc
         JOIN "classes" c ON c."id" = sc."classesId"
         WHERE sc."servantsId" = ANY($1::uuid[])`,
        [servantIds],
      ),
      query<{
        entityId: string;
        action: string;
        before: Record<string, unknown> | null;
        after: Record<string, unknown> | null;
        createdAt: Date;
      }>(
        `SELECT DISTINCT ON ("entityId")
           "entityId", "action", "before", "after", "createdAt"
         FROM "audit_logs"
         WHERE "entityType" = 'servant_class_membership'
           AND "action" IN ('servant.transferred', 'servant.transfer_cancelled', 'class_member.transferred')
           AND "entityId" = ANY($1::uuid[])
         ORDER BY "entityId", "createdAt" DESC`,
        [servantIds],
      ),
    ])
      : [[], []] as [
        Array<{ servantId: string; classId: string; className: string; classGrade: string; isClassLeader: boolean }>,
        Array<{ entityId: string; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; createdAt: Date }>,
      ];

    for (const row of classRows) {
      if (!classesMap[row.servantId]) classesMap[row.servantId] = [];
      classesMap[row.servantId].push({
        id: row.classId,
        name: row.className,
        grade: row.classGrade,
        isClassLeader: row.isClassLeader,
      });
    }

    // The latest transfer is part of the servant row so the list can offer
    // "cancel transfer" without a second round trip. A later cancellation
    // supersedes the move and hides the action.
    const lastTransfers = new Map<string, {
      fromClassId: string;
      fromClassName: string;
      toClassId: string;
      toClassName: string;
      at: Date;
    }>();
    if (servantIds.length > 0) {
      for (const row of transferRows) {
        if (row.action !== 'servant.transferred' && row.action !== 'class_member.transferred') {
          continue;
        }
        const from = row.before ?? {};
        const to = row.after ?? {};
        const fromClassId = typeof from.classId === 'string' ? from.classId : null;
        const toClassId = typeof to.classId === 'string' ? to.classId : null;
        if (!fromClassId || !toClassId) continue;
        lastTransfers.set(row.entityId, {
          fromClassId,
          fromClassName: typeof from.className === 'string' ? from.className : '',
          toClassId,
          toClassName: typeof to.className === 'string' ? to.className : '',
          at: row.createdAt,
        });
      }
    }

    const data = servants.map((s) => {
      const servantClasses = classesMap[s.id] || [];
      const media = mediaDescriptorFromMeta(
        { hasMedia: s.hasAvatar, externalUrl: s.avatarUrl, version: s.avatarVersion },
        `/api/servants/${s.id}/avatar`,
      );
      const { phone, email, hasAvatar: _has, avatarUrl: _url, avatarVersion: _ver, totalCount: _tc, ...rest } = s;
      void _has;
      void _url;
      void _ver;
      void _tc;
      return {
        ...rest,
        avatar: media.url,
        hasAvatar: media.hasMedia,
        avatarVersion: media.version,
        ...(canViewContact ? { phone, email } : {}),
        classes: servantClasses,
        generalService: servantClasses.some((c) => isGeneralServiceGrade(c.grade)),
        lastTransfer: lastTransfers.get(s.id) ?? null,
      };
    });

    return jsonResponse({
      data,
      total,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error: unknown) {
    // Never log query parameters or row data: the directory contains contact
    // details. The message alone is enough to diagnose a missing migration.
    console.error(
      'Get servants failed:',
      error instanceof Error ? error.message : 'unknown error',
    );
    return serverError('فشل جلب قائمة الخدام');
  }
}

async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);

    const broadManager =
      access.privileged || access.permissions?.includes('servants.write') === true;
    if (!broadManager && !isClassLeaderAccess(access)) {
      return forbidden('إدارة الخدام متاحة للمسؤول والكاهن وقائد الفصل فقط');
    }
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    const scopedServiceClassIds =
      access.privileged && access.serviceScoped && !access.allServices
        ? access.classIds
        : null;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return badRequest('بيانات غير صالحة');
    const {
      name,
      phone,
      email,
      role = 'خادم',
      classIds = [],
      generalService,
    } = body as Record<string, unknown>;

    if (typeof name !== 'string' || !name.trim() || typeof phone !== 'string' || !phone.trim()) {
      return badRequest('الاسم ورقم الهاتف مطلوبان');
    }

    const roleCode = normalizeServantRole(role);
    if (!roleCode) {
      return badRequest('صفة الخدمة غير صالحة');
    }
    if (!canAssignServantRole(access, roleCode)) {
      return forbidden('غير مسموح بتعيين هذه الصفة');
    }
    if (roleCode === 'admin' || roleCode === 'priest') {
      return forbidden('إنشاء حساب مسؤول أو كاهن متاح عبر رمز يصدره Super Admin فقط');
    }
    if (roleCode === 'class_leader') {
      return badRequest('قائد الفصل يُعيَّن لكل فصل من قائمة أعضاء الفصل');
    }
    const roleLabel = servantRoleLabel(roleCode);

    if (isPrivilegedServantRole(roleCode) && !canManagePrivilegedServants(access)) {
      return forbidden('إضافة مسؤول أو أب كاهن متاحة للمسؤول والكاهن فقط');
    }

    const tenantId = requireTenantContext().churchId;
    await ensureDefaultClasses();

    const churchClasses = await query<ServiceClass & { leadServantId: string | null }>(
      `SELECT "id", "name", "grade"::text AS "grade", "isActive", "leadServantId"
       FROM "classes"
       WHERE "churchId" = $1 AND "deletedAt" IS NULL
         AND ($2::uuid[] IS NULL OR "id" = ANY($2::uuid[]))`,
      [tenantId, scopedServiceClassIds],
    );

    const parsed = parseServiceSelection({ classIds, generalService });
    if (parsed.invalid.length > 0) {
      return badRequest('أحد معرفات الفصول غير صالح');
    }

    const selection = resolveServiceSelection({
      classes: churchClasses,
      requestedClassIds: parsed.classIds ?? [],
      generalService: parsed.generalService ?? (roleCode === 'general_servant'),
      roleCode,
      allowedClassIds: broadManager ? scopedServiceClassIds : (access.ledClassIds ?? []),
    });

    if (!selection.ok) {
      const err = serviceSelectionMessage(selection.error);
      return err.status === 403 ? forbidden(err.message) : badRequest(err.message);
    }

    const assignedClassIds: string[] = [
      ...selection.classIds,
      ...(selection.generalService && selection.generalClassId ? [selection.generalClassId] : []),
    ];

    const newServant = await queryOne<{
      id: string;
      name: string;
      phone: string;
      email: string | null;
      role: string;
      avatar: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `INSERT INTO "servants" ("id", "name", "phone", "email", "role", "createdAt", "updatedAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, now(), now())
       RETURNING *`,
      [name.trim(), phone.trim(), typeof email === 'string' && email.trim() ? email.trim() : null, roleLabel],
    );

    if (!newServant) {
      return serverError('فشل إنشاء الخادم');
    }

    if (assignedClassIds.length > 0) {
      // One round trip instead of one query per class: each sequential Neon
      // HTTP call adds network latency to the "add servant" request.
      await query(
        `INSERT INTO "servants_classes" ("servantsId", "classesId")
         SELECT $1::uuid, class_id FROM unnest($2::uuid[]) AS class_id
         ON CONFLICT DO NOTHING`,
        [newServant.id, assignedClassIds],
      );
    }

    await reconcileServantLeadership(newServant.id, newServant.role);

    const assignedClasses = churchClasses
      .filter((c) => assignedClassIds.includes(c.id.toLowerCase()) || assignedClassIds.includes(c.id))
      .map((c) => ({ id: c.id, name: c.name, grade: c.grade }));

    return jsonResponse(
      {
        ...newServant,
        classes: assignedClasses,
        generalService: assignedClasses.some((c) => isGeneralServiceGrade(c.grade)),
      },
      201,
    );
  } catch (error: unknown) {
    console.error('Create servant error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل إضافة الخادم');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
