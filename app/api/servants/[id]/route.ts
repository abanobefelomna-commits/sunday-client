import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne, transaction } from '@/src/server/db';
import { removeUserMembership } from '@/src/server/platform/memberships';
import { requireTenantContext } from '@/src/server/tenant/context';
import {
  getAuthUser,
  getAccessContext,
  invalidateAccessContextCache,
  canAssignServantRole,
  canManageServantRecord,
  isClassLeaderAccess,
  forbiddenServiceSelection,
  jsonResponse,
  notFound,
  forbidden,
  badRequest,
  unauthorized,
  serverError,
} from '@/src/server/middleware';
import {
  claimClassLeadership,
  loadServantAccessRecord,
  isPrivilegedServantRole,
  normalizeServantRole,
  reconcileServantLeadership,
  servantRoleLabel,
  type ServantAccessRecord,
} from '@/src/server/servants';
import { revokeAllUserRefreshTokens } from '@/src/server/auth';
import { recordAudit, requestIp } from '@/src/server/audit';
import { isUuid } from '@/src/server/validation';
import { mediaDescriptorFromMeta } from '@/src/server/upload';
import { canManagePrivilegedServants, canViewServantContact } from '@/src/server/access';
import { servantBelongsToServices } from '@/src/server/services';
import type { AccessContext } from '@/src/server/middleware';
import {
  isGeneralServiceGrade,
  membershipDelta,
  mergeScopedMembership,
  parseServiceSelection,
  partitionServiceClasses,
  resolveServiceSelection,
  type ServiceClass,
  type ServiceSelectionError,
} from '@/src/server/service-places';

function serviceSelectionMessage(error: ServiceSelectionError): { status: 400 | 403; message: string } {
  switch (error) {
    case 'leader_scope':
      return { status: 403, message: 'غير مسموح بنقل الخادم خارج فصلك' };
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

const MEMBERSHIP_ACTIONS = new Set([
  'promote',
  'cancel-promotion',
  'transfer',
  'cancel-transfer',
]);

type ActionClass = { id: string; name: string; grade: string };

async function loadActionClass(churchId: string, classId: string): Promise<ActionClass | null> {
  return queryOne<ActionClass>(
    `SELECT "id", "name", "grade"::text AS "grade"
     FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2
       AND "deletedAt" IS NULL AND "isActive" = true
     LIMIT 1`,
    [classId, churchId],
  );
}

async function isClassMember(servantId: string, classId: string): Promise<boolean> {
  const row = await queryOne<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM "servants_classes"
       WHERE "servantsId" = $1 AND "classesId" = $2
     ) AS "present"`,
    [servantId, classId],
  );
  return row?.present === true;
}

async function isClassLeaderOf(servantId: string, classId: string): Promise<boolean> {
  const row = await queryOne<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM "class_leaders"
       WHERE "servantsId" = $1 AND "classId" = $2
     ) AS "present"`,
    [servantId, classId],
  );
  return row?.present === true;
}

/**
 * Promotion, transfer, and their cancellations are church-wide membership
 * operations. They are deliberately limited to administrators and priests (the
 * same authority that manages privileged servants); class leaders and ordinary
 * servants never reach this branch even if they can edit a servant profile.
 */
async function handleMembershipAction(
  req: Request,
  access: AccessContext,
  servantId: string,
  record: ServantAccessRecord,
  body: Record<string, unknown>,
): Promise<Response> {
  const action = String(body.action || '');
  if (!MEMBERSHIP_ACTIONS.has(action)) return badRequest('الإجراء غير صالح');
  if (!canManagePrivilegedServants(access)) {
    return forbidden('هذا الإجراء متاح للمسؤول والكاهن فقط');
  }
  if (record.userId && record.userId === access.userId) {
    return forbidden('لا يمكنك تغيير صفتك القيادية بنفسك');
  }
  if (isPrivilegedServantRole(record.role)) {
    return forbidden('لا يمكن تعديل المسؤول أو الأب الكاهن بهذا الإجراء');
  }
  if (record.userId) {
    const linked = await queryOne<{ role: string }>(
      `SELECT "role" FROM "users" WHERE "id" = $1 LIMIT 1`,
      [record.userId],
    );
    if (linked && (linked.role === 'admin' || linked.role === 'priest')) {
      return forbidden('لا يمكن تعديل حساب المسؤول أو الأب الكاهن بهذا الإجراء');
    }
  }

  const { churchId } = requireTenantContext();
  const isTransferAction = action === 'transfer' || action === 'cancel-transfer';
  const classId = typeof body.classId === 'string' ? body.classId.trim() : '';
  const toClassId = typeof body.toClassId === 'string' ? body.toClassId.trim() : '';
  if (!isUuid(classId)) return badRequest('معرّف الفصل غير صالح');
  if (isTransferAction && !isUuid(toClassId)) return badRequest('معرّف الفصل الجديد غير صالح');
  if (isTransferAction && classId === toClassId) {
    return badRequest('اختر فصلًا مختلفًا عن الفصل الحالي');
  }

  const actionClass = await loadActionClass(churchId, classId);
  if (!actionClass) return notFound('الفصل غير موجود');
  const targetClass = isTransferAction ? await loadActionClass(churchId, toClassId) : null;
  if (isTransferAction && !targetClass) return notFound('الفصل الجديد غير موجود');

  if (action === 'promote') {
    if (actionClass.grade === 'general') {
      return badRequest('لا يمكن ترقية خادم الفقرة العامة إلى قائد فصل');
    }
    if (!(await isClassMember(servantId, classId))) {
      return badRequest('الخادم ليس عضوًا في هذا الفصل');
    }
    if (await isClassLeaderOf(servantId, classId)) {
      return badRequest('الخادم قائد لهذا الفصل بالفعل');
    }

    const assigned = await queryOne<{ classId: string; servantId: string }>(
      `WITH assigned AS (
         INSERT INTO "class_leaders" ("classId", "servantsId", "assignedBy")
         VALUES ($1, $2, $3)
         ON CONFLICT ("classId", "servantsId") DO NOTHING
         RETURNING "classId", "servantsId"
       ),
       primary_leader AS (
         UPDATE "classes" c
         SET "leadServantId" = assigned."servantsId", "updatedAt" = now()
         FROM assigned
         WHERE c."id" = assigned."classId" AND c."leadServantId" IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM "classes" existing
             WHERE existing."leadServantId" = assigned."servantsId"
               AND existing."id" <> c."id"
           )
         RETURNING c."id"
       )
       SELECT "classId", "servantsId" AS "servantId" FROM assigned`,
      [classId, servantId, access.userId],
    );
    if (!assigned) return notFound('تعذر تعيين قائد الفصل');

    await query(
      `UPDATE "servants" SET "role" = 'قائد فصل', "updatedAt" = now() WHERE "id" = $1`,
      [servantId],
    );
    if (record.userId) invalidateAccessContextCache(record.userId);
    await recordAudit({
      actorId: access.userId,
      action: 'servant.promoted',
      entityType: 'servant_class_membership',
      entityId: servantId,
      before: { classId, className: actionClass.name, isLeader: false },
      after: { classId, className: actionClass.name, isLeader: true },
      ip: requestIp(req),
    });
    return jsonResponse({
      success: true,
      action,
      classId,
      className: actionClass.name,
      role: 'قائد فصل',
    });
  }

  if (action === 'cancel-promotion') {
    const removed = await queryOne<{ classId: string; servantId: string }>(
      `WITH removed AS (
         DELETE FROM "class_leaders"
         WHERE "classId" = $1 AND "servantsId" = $2
         RETURNING "classId", "servantsId"
       ),
       primary_leader AS (
         UPDATE "classes" c
         SET "leadServantId" = NULL, "updatedAt" = now()
         FROM removed
         WHERE c."id" = removed."classId" AND c."leadServantId" = removed."servantsId"
         RETURNING c."id"
       )
       SELECT "classId", "servantsId" AS "servantId" FROM removed`,
      [classId, servantId],
    );
    if (!removed) return notFound('الخادم ليس قائدًا لهذا الفصل');

    const remaining = await queryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM "class_leaders" WHERE "servantsId" = $1`,
      [servantId],
    );
    let nextRole = record.role;
    if ((remaining?.count ?? 0) === 0 && normalizeServantRole(record.role) === 'class_leader') {
      await query(
        `UPDATE "servants" SET "role" = 'خادم', "updatedAt" = now() WHERE "id" = $1`,
        [servantId],
      );
      nextRole = 'خادم';
    }
    if (record.userId) invalidateAccessContextCache(record.userId);

    await recordAudit({
      actorId: access.userId,
      action: 'servant.promotion_cancelled',
      entityType: 'servant_class_membership',
      entityId: servantId,
      before: { classId, className: actionClass.name, isLeader: true },
      after: { classId, className: actionClass.name, isLeader: false },
      ip: requestIp(req),
    });
    return jsonResponse({
      success: true,
      action,
      classId,
      className: actionClass.name,
      role: nextRole,
    });
  }

  if (action === 'transfer') {
    if (!(await isClassMember(servantId, classId))) {
      return notFound('الخادم ليس عضوًا في الفصل الحالي');
    }
    if (await isClassLeaderOf(servantId, classId)) {
      return badRequest('ألغِ ترقية الخادم قبل نقله إلى فصل آخر');
    }
    if (await isClassMember(servantId, toClassId)) {
      return badRequest('الخادم عضو في الفصل المطلوب بالفعل');
    }

    await transaction([
      {
        text: `DELETE FROM "servants_classes" WHERE "servantsId" = $1 AND "classesId" = $2`,
        params: [servantId, classId],
      },
      {
        text: `INSERT INTO "servants_classes" ("servantsId", "classesId")
               VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        params: [servantId, toClassId],
      },
    ]);
    if (record.userId) invalidateAccessContextCache(record.userId);

    await recordAudit({
      actorId: access.userId,
      action: 'servant.transferred',
      entityType: 'servant_class_membership',
      entityId: servantId,
      before: { classId, className: actionClass.name },
      after: { classId: toClassId, className: targetClass?.name ?? null },
      ip: requestIp(req),
    });
    return jsonResponse({
      success: true,
      action,
      fromClassId: classId,
      fromClassName: actionClass.name,
      toClassId,
      toClassName: targetClass?.name ?? null,
    });
  }

  // cancel-transfer: `classId` is the class the servant was moved to and
  // `toClassId` is the class they should return to.
  if (!(await isClassMember(servantId, classId))) {
    return notFound('الخادم ليس عضوًا في الفصل الحالي');
  }
  if (await isClassLeaderOf(servantId, classId)) {
    return badRequest('ألغِ الترقية قبل إلغاء النقل');
  }
  if (await isClassMember(servantId, toClassId)) {
    return badRequest('الخادم عضو في الفصل الأصلي بالفعل');
  }

  const previousTransfer = await queryOne<{ id: string }>(
    `SELECT "id" FROM "audit_logs"
     WHERE "entityType" = 'servant_class_membership'
       AND "action" = 'servant.transferred'
       AND "entityId" = $1
       AND ("before"->>'classId') = $2
       AND ("after"->>'classId') = $3
     ORDER BY "createdAt" DESC
     LIMIT 1`,
    [servantId, toClassId, classId],
  );
  if (!previousTransfer) return notFound('لا يوجد نقل سابق لهذا الخادم يمكن إلغاؤه');

  await transaction([
    {
      text: `DELETE FROM "servants_classes" WHERE "servantsId" = $1 AND "classesId" = $2`,
      params: [servantId, classId],
    },
    {
      text: `INSERT INTO "servants_classes" ("servantsId", "classesId")
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      params: [servantId, toClassId],
    },
  ]);
  if (record.userId) invalidateAccessContextCache(record.userId);

  await recordAudit({
    actorId: access.userId,
    action: 'servant.transfer_cancelled',
    entityType: 'servant_class_membership',
    entityId: servantId,
    before: { classId, className: actionClass.name },
    after: { classId: toClassId, className: targetClass?.name ?? null },
    ip: requestIp(req),
  });
  return jsonResponse({
    success: true,
    action,
    fromClassId: classId,
    fromClassName: actionClass.name,
    toClassId,
    toClassName: targetClass?.name ?? null,
  });
}

async function GETHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الخادم غير صالح');

    const record = await loadServantAccessRecord(id);
    if (!record) {
      return notFound('الخادم غير موجود');
    }
    if (
      access.privileged &&
      access.serviceScoped &&
      !access.allServices &&
      (access.adminServiceIds ?? []).length > 0 &&
      !(await servantBelongsToServices(id, access.adminServiceIds ?? []))
    ) {
      return forbidden('غير مسموح بعرض بيانات خادم من خدمة أخرى');
    }

    // Every registered member of the church may open a servant profile. The
    // contact fields are removed unless the account may view them.
    const canViewContact = canViewServantContact(access);
    const classes = await query<{
      id: string;
      name: string;
      grade: string;
    }>(
      `SELECT c."id", c."name", c."grade"
       FROM "classes" c
       JOIN "servants_classes" sc ON sc."classesId" = c."id"
       WHERE sc."servantsId" = $1`,
      [id],
    );

    const servant = await queryOne<{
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
    }>(`SELECT "id", "name", "phone", "email", "role",
               ("avatar" IS NOT NULL AND "avatar" <> '') AS "hasAvatar",
               CASE WHEN "avatar" IS NOT NULL AND "avatar" <> '' AND "avatar" NOT LIKE 'data:%' AND "avatar" NOT LIKE 'r2:%'
                 THEN "avatar" ELSE NULL END AS "avatarUrl",
               FLOOR(EXTRACT(EPOCH FROM "updatedAt"))::bigint::text AS "avatarVersion",
               "createdAt", "updatedAt"
        FROM "servants" WHERE "id" = $1 LIMIT 1`, [id]);
    if (!servant) return notFound('الخادم غير موجود');

    const media = mediaDescriptorFromMeta(
      { hasMedia: servant.hasAvatar, externalUrl: servant.avatarUrl, version: servant.avatarVersion },
      `/api/servants/${servant.id}/avatar`,
    );
    const { phone, email, hasAvatar: _h, avatarUrl: _u, avatarVersion: _v, ...rest } = servant;
    void _h;
    void _u;
    void _v;

    return jsonResponse({
      ...rest,
      avatar: media.url,
      hasAvatar: media.hasMedia,
      avatarVersion: media.version,
      ...(canViewContact ? { phone, email } : {}),
      classes,
      generalService: classes.some((c) => isGeneralServiceGrade(c.grade)),
    });
  } catch (error: unknown) {
    console.error('Get servant error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب تفاصيل الخادم');
  }
}

async function PATCHHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الخادم غير صالح');

    const record = await loadServantAccessRecord(id);
    if (!record) return notFound('الخادم غير موجود');
    if (isPrivilegedServantRole(record.role) && !canManagePrivilegedServants(access)) {
      return forbidden('غير مسموح بتعديل بيانات المسؤول أو الكاهن');
    }
    if (!canManageServantRecord(access, record)) {
      return forbidden('غير مسموح بتعديل بيانات هذا الخادم');
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return badRequest('بيانات غير صالحة');
    const action = (body as Record<string, unknown>).action;
    if (typeof action === 'string' && MEMBERSHIP_ACTIONS.has(action)) {
      return handleMembershipAction(
        req,
        access,
        id,
        record,
        body as Record<string, unknown>,
      );
    }
    const { name, phone, email, role, classIds, generalService } = body as Record<string, unknown>;

    // Contact details are administration/`servants.write` only. A class leader
    // editing a servant in their class can change the name and places, never
    // the private phone/email fields.
    const canViewContact = canViewServantContact(access);
    if (!canViewContact && (phone !== undefined || email !== undefined)) {
      return forbidden('تعديل بيانات التواصل متاح للمسؤول والكاهن فقط');
    }

    let canonicalRole: string | null = null;
    if (role !== undefined && role !== null) {
      const code = normalizeServantRole(role);
      if (!code) {
        return badRequest('صفة الخدمة غير صالحة');
      }
      if (code === 'admin' || code === 'priest') {
        return forbidden('تغيير دور المسؤول أو الكاهن متاح لـ Super Admin فقط');
      }
      if (code === 'class_leader') {
        return badRequest('صفة قائد الفصل مرتبطة بالفصل وتُدار من قائمة أعضائه');
      }
      if (!canAssignServantRole(access, code)) {
        return forbidden('غير مسموح بتعيين هذه الصفة');
      }
      canonicalRole = servantRoleLabel(code);
    }

    // Only administrators/priests (or roles.manage) may touch or create a
    // privileged servant, so servants.write alone cannot escalate privileges.
    if (isPrivilegedServantRole(record.role) && canonicalRole !== null) {
      return forbidden('تغيير دور المسؤول أو الكاهن متاح لـ Super Admin فقط');
    }

    const finalRole = canonicalRole ?? record.role;
    const finalRoleCode = normalizeServantRole(finalRole) ?? 'servant';
    const privilegedFinalRole = finalRoleCode === 'admin' || finalRoleCode === 'priest';
    const leaderFinalRole = finalRoleCode === 'class_leader';

    const tenantId = requireTenantContext().churchId;
    const churchClasses = await query<ServiceClass & { leadServantId: string | null }>(
      `SELECT "id", "name", "grade"::text AS "grade", "isActive", "leadServantId"
       FROM "classes"
       WHERE "churchId" = $1 AND "deletedAt" IS NULL`,
      [tenantId],
    );
    const { general: generalClass } = partitionServiceClasses(churchClasses);
    const generalClassId = generalClass?.id.toLowerCase() ?? null;
    const existingLower = record.classIds.map((c) => c.toLowerCase());
    const existingPrimary = existingLower.filter((c) => c !== generalClassId);
    const existingGeneral = generalClassId ? existingLower.includes(generalClassId) : false;

    const parsed = parseServiceSelection({ classIds, generalService });
    if (parsed.invalid.length > 0) {
      return badRequest('أحد معرفات الفصول غير صالح');
    }

    const membershipTouched =
      parsed.classIds !== null ||
      parsed.generalService !== null ||
      (canonicalRole !== null && canonicalRole !== record.role);

    let nextClassIds: string[] | null = null;
    if (membershipTouched) {
      if (isClassLeaderAccess(access)) {
        if (parsed.generalService !== null && parsed.generalService !== existingGeneral) {
          return forbidden('تعديل خدمة الفكرة العامة متاح للمسؤول والكاهن فقط');
        }
        const led = (access.ledClassIds ?? []).map((c) => c.toLowerCase());
        const requestedPrimary = parsed.classIds ?? existingPrimary;
        // A class leader can only toggle membership in their own led class(es),
        // without deleting memberships in other classes or general service.
        const mergedPrimary = mergeScopedMembership({
          existingClassIds: existingPrimary,
          requestedClassIds: requestedPrimary,
          editableClassIds: led,
        });
        nextClassIds = [
          ...mergedPrimary,
          ...(existingGeneral && generalClassId ? [generalClassId] : []),
        ];
        if (nextClassIds.length === 0) {
          return badRequest('يجب أن يظل الخادم معيّنًا لفصل واحد على الأقل');
        }
      } else {
        const selection = resolveServiceSelection({
          classes: churchClasses,
          requestedClassIds: parsed.classIds ?? existingPrimary,
          generalService:
            parsed.generalService !== null
              ? parsed.generalService
              : finalRoleCode === 'general_servant'
                ? true
                : existingGeneral,
          roleCode: finalRoleCode,
        });

        if (!selection.ok) {
          const err = serviceSelectionMessage(selection.error);
          return err.status === 403 ? forbidden(err.message) : badRequest(err.message);
        }

        if (leaderFinalRole && selection.classIds.length === 1) {
          const target = churchClasses.find((c) => c.id.toLowerCase() === selection.classIds[0]);
          if (target?.leadServantId && target.leadServantId !== id) {
            return forbidden('هذا الفصل لديه قائد بالفعل');
          }
        }

        nextClassIds = [
          ...selection.classIds,
          ...(selection.generalService && selection.generalClassId ? [selection.generalClassId.toLowerCase()] : []),
        ];
      }
    }

    const updated = await queryOne<{
      id: string;
      name: string;
      phone: string | null;
      email: string | null;
      role: string;
      avatar: string | null;
      createdAt: Date;
      updatedAt: Date;
    }>(
      `UPDATE "servants"
       SET "name" = COALESCE($1, "name"),
           "phone" = COALESCE($2, "phone"),
           "email" = CASE WHEN $3::boolean THEN $4 ELSE "email" END,
           "role" = COALESCE($5, "role"),
           "updatedAt" = now()
       WHERE "id" = $6
       RETURNING *`,
      [
        typeof name === 'string' && name.trim() ? name.trim() : null,
        typeof phone === 'string' && phone.trim() ? phone.trim() : null,
        email !== undefined,
        typeof email === 'string' && email.trim() ? email.trim() : null,
        canonicalRole,
        id,
      ],
    );

    if (!updated) {
      return notFound('الخادم غير موجود');
    }

    if (nextClassIds !== null) {
      const delta = membershipDelta(existingLower, nextClassIds);
      if (delta.remove.length > 0) {
        await query(
          `DELETE FROM "servants_classes"
           WHERE "servantsId" = $1 AND "classesId" = ANY($2::uuid[])`,
          [id, delta.remove],
        );
      }
      for (const cId of delta.add) {
        await query(
          `INSERT INTO "servants_classes" ("servantsId", "classesId")
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [id, cId],
        );
      }
    }

    await reconcileServantLeadership(id, finalRole);

    if (leaderFinalRole && !privilegedFinalRole) {
      const leaderClassId = (nextClassIds ?? existingLower)[0];
      if (leaderClassId) {
        const cls = await queryOne<{ leadServantId: string | null }>(
          `SELECT "leadServantId" FROM "classes" WHERE "id" = $1 LIMIT 1`,
          [leaderClassId],
        );
        if (!cls) return badRequest('الفصل المختار غير صالح');
        if (cls.leadServantId && cls.leadServantId !== id) {
          return forbidden('هذا الفصل لديه قائد بالفعل');
        }
        // Moving a leader to another class must release the previous class.
        await query(
          `UPDATE "classes" SET "leadServantId" = NULL, "updatedAt" = now()
           WHERE "leadServantId" = $1 AND "id" <> $2`,
          [id, leaderClassId],
        );
        if (!cls.leadServantId) {
          await claimClassLeadership(id, leaderClassId);
        }
      }
    }

    if (record.userId) invalidateAccessContextCache(record.userId);

    const updatedClasses = await query<{ id: string; name: string; grade: string }>(
      `SELECT c."id", c."name", c."grade"
       FROM "classes" c
       JOIN "servants_classes" sc ON sc."classesId" = c."id"
       WHERE sc."servantsId" = $1`,
      [id],
    );

    const { phone: updatedPhone, email: updatedEmail, ...updatedRest } = updated;

    return jsonResponse({
      ...updatedRest,
      ...(canViewContact ? { phone: updatedPhone, email: updatedEmail } : {}),
      classes: updatedClasses,
      generalService: updatedClasses.some((c) => isGeneralServiceGrade(c.grade)),
    });
  } catch (error: unknown) {
    console.error('Update servant error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تعديل بيانات الخادم');
  }
}

async function DELETEHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    const serviceDenied = forbiddenServiceSelection(req, access);
    if (serviceDenied) return serviceDenied;
    const { id } = await params;
    if (!isUuid(id)) return badRequest('معرّف الخادم غير صالح');

    const record = await loadServantAccessRecord(id);
    if (!record) return notFound('الخادم غير موجود');
    if (!canManageServantRecord(access, record)) {
      return forbidden('غير مسموح بحذف هذا الخادم');
    }
    if (isPrivilegedServantRole(record.role) && !canManagePrivilegedServants(access)) {
      return forbidden('حذف المسؤول أو الأب الكاهن متاح للمسؤول والكاهن فقط');
    }

    // A linked privileged account can never be removed through the servant
    // directory, even if the servant row label drifted from the account role.
    let linkedUserRole: string | null = null;
    if (record.userId) {
      const linked = await queryOne<{ role: string }>(
        `SELECT "role" FROM "users" WHERE "id" = $1 LIMIT 1`,
        [record.userId],
      );
      linkedUserRole = linked?.role ?? null;
      if (linkedUserRole && ['admin', 'priest'].includes(linkedUserRole) && !access.privileged) {
        return forbidden('غير مسموح بحذف حساب مسؤول أو كاهن');
      }
    }

    const statements = [
      {
        text: `UPDATE "classes" SET "leadServantId" = NULL, "updatedAt" = now()
               WHERE "leadServantId" = $1`,
        params: [id],
      },
      {
        text: `UPDATE "children" SET "assignedServantId" = NULL, "updatedAt" = now()
               WHERE "assignedServantId" = $1`,
        params: [id],
      },
      {
        text: `UPDATE "visitations" SET "servantId" = NULL WHERE "servantId" = $1`,
        params: [id],
      },
      {
        text: `UPDATE "follow_ups" SET "servantId" = NULL, "updatedAt" = now()
               WHERE "servantId" = $1`,
        params: [id],
      },
      {
        text: `DELETE FROM "servants_classes" WHERE "servantsId" = $1`,
        params: [id],
      },
      {
        text: `DELETE FROM "servants" WHERE "id" = $1`,
        params: [id],
      },
    ];

    // A regular account has no reason to survive its servant profile: deleting
    // the row also removes personal data, sessions and role bindings. Accounts
    // with a privileged role are kept so the church cannot lose its admins.
    const deleteLinkedUser =
      record.userId !== null && !['admin', 'priest'].includes(linkedUserRole ?? '');
    if (deleteLinkedUser) {
      statements.push({
        text: `DELETE FROM "users" WHERE "id" = $1`,
        params: [record.userId as string],
      });
    }

    await transaction(statements);

    if (deleteLinkedUser && record.userId) {
      const tenant = requireTenantContext();
      await removeUserMembership({
        churchId: tenant.churchId,
        userId: record.userId,
      }).catch((err) => console.warn('[servants/DELETE] membership cleanup skipped:', err));
    }

    if (record.userId && !deleteLinkedUser) {
      await revokeAllUserRefreshTokens(record.userId);
    }
    if (record.userId) {
      invalidateAccessContextCache(record.userId);
    }

    await recordAudit({
      actorId: access.userId,
      action: 'servant.delete',
      entityType: 'servant',
      entityId: id,
      before: { role: record.role, classIds: record.classIds },
      ip: requestIp(req),
    });

    return jsonResponse({ message: 'تم حذف الخادم وكل بياناته نهائيًا' });
  } catch (error: unknown) {
    console.error('Delete servant error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف الخادم');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
