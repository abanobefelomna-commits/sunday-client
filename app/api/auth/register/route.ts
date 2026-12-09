import { NextResponse } from 'next/server';
import { query, queryOne, transaction } from '@/src/server/db';
import {
  hashPassword,
  accessCookie,
  issueRefreshToken,
  normalizeEmail,
  refreshCookie,
  sessionCookie,
  signAccessToken,
  validatePasswordStrength,
} from '@/src/server/auth';
import {
  badRequest,
  conflict,
  getAccessContext,
  serverError,
} from '@/src/server/middleware';
import { syncServantFromUser } from '@/src/server/servants';
import { ensureDefaultClasses } from '@/src/server/classes';
import { applyTenantCookie, withResolvedTenant } from '@/src/server/tenant/route';
import { hostIdentifiesTenant } from '@/src/server/tenant/resolve';
import {
  hasGlobalEmailMembership,
  removeUserMembership,
  upsertUserMembership,
} from '@/src/server/platform/memberships';
import {
  consumeChurchJoinCode,
  consumeChurchRoleCode,
  releaseChurchJoinCode,
  releaseChurchRoleCode,
} from '@/src/server/platform/church-code-redemption';
import {
  resolveRegistrationCode,
  type ResolvedRegistrationCode,
} from '@/src/server/platform/registration-codes';
import {
  getRequestIp,
  rateLimit,
  rateLimitedResponse,
  requireSameOrigin,
} from '@/src/server/security';

const VALID_GRADES = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'general'];

/**
 * Member self-registration.
 *
 * Every member account is stored in the selected church database and receives
 * a local session immediately; mailbox verification is not part of sign-in.
 *
 * Privileged roles (admin / priest) require a purpose-specific code issued for
 * the resolved church and managed by the Super Admin.
 */
export async function POST(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  let body: {
    name?: string;
    email?: string;
    phone?: string;
    password?: string;
    requestClassLeadership?: boolean;
    grades?: unknown;
    church?: string;
    churchSlug?: string;
    churchCode?: string;
  };
  try {
    body = await req.json();
  } catch {
    return badRequest('بيانات التسجيل غير صالحة');
  }

  const ip = getRequestIp(req);
  const limit = rateLimit(`register:${ip}`, 5, 60 * 60);
  if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);

  const requestedSlug = typeof body.church === 'string'
    ? body.church
    : typeof body.churchSlug === 'string'
      ? body.churchSlug
      : '';
  let explicitSlug = requestedSlug.trim().toLowerCase() || null;

  // One registration code is validated centrally. The server resolves its
  // purpose, church, and authorized role; the client cannot choose a role and
  // cannot name a different church id.
  const rawChurchCode = typeof body.churchCode === 'string' ? body.churchCode.trim() : '';
  const leadershipRequestIntent = body.requestClassLeadership === true;
  if (body.requestClassLeadership !== undefined && typeof body.requestClassLeadership !== 'boolean') {
    return badRequest('Invalid class leadership request.');
  }
  let resolvedCode: ResolvedRegistrationCode | null = null;
  if (rawChurchCode) {
    if (rawChurchCode.length > 64) {
      return badRequest('رمز التسجيل غير صالح أو منتهي الصلاحية');
    }
    try {
      resolvedCode = await resolveRegistrationCode(rawChurchCode);
    } catch (error) {
      console.error(
        '[register] registration code lookup failed:',
        error instanceof Error ? error.name : 'UnknownError',
      );
      return serverError('تعذر التحقق من رمز الكنيسة الآن. حاول مرة أخرى لاحقًا.');
    }
    if (!resolvedCode) {
      return badRequest('رمز التسجيل غير صالح أو منتهي الصلاحية أو تم استخدامه');
    }
    if (explicitSlug && explicitSlug !== resolvedCode.churchSlug) {
      return badRequest('رمز الدعوة لا يخص الكنيسة المحددة');
    }
    explicitSlug = resolvedCode.churchSlug;
  }

  // Without a code the tenant must come from an explicit slug or its verified
  // church host. Open registration always grants only the ordinary servant role.
  if (!rawChurchCode && !explicitSlug) {
    let hostOk = false;
    try {
      hostOk = await hostIdentifiesTenant(req);
    } catch {
      hostOk = false;
    }
    if (!hostOk) {
      return badRequest('اختر كنيستك من قائمة الكنائس أو استخدم رابط كنيستك');
    }
  }

  return withResolvedTenant(
    req,
    explicitSlug,
    async (_req, tenant) => {
    let consumedRolePurpose: 'admin' | 'priest' | 'class_leader' | null = null;
    let consumedJoinCodeId: string | null = null;
    let roleCodeId: string | null = null;
    const releaseReservedCodes = async () => {
      if (roleCodeId && consumedRolePurpose) {
        await releaseChurchRoleCode({
          codeId: roleCodeId,
          churchId: tenant.churchId,
          purpose: consumedRolePurpose,
        });
        consumedRolePurpose = null;
      }
      if (consumedJoinCodeId) {
        await releaseChurchJoinCode({ codeId: consumedJoinCodeId, churchId: tenant.churchId });
        consumedJoinCodeId = null;
      }
    };
    try {
      const name = String(body.name || '').trim();
      const email = normalizeEmail(String(body.email || ''));
      const phone = String(body.phone || '').trim();
      const password = typeof body.password === 'string' ? body.password : '';

      if (!name || !email || !phone || !password) {
        return badRequest('الاسم، البريد الإلكتروني، رقم الهاتف، وكلمة المرور مطلوبة');
      }
      if (name.length > 160) return badRequest('الاسم أطول من الحد المسموح');

      // The password is always owned by this application and stored as an
      // Argon2id hash in the church's own database. No external credential
      // provider is consulted during registration or sign-in.
      const passwordError = validatePasswordStrength(password);
      if (passwordError) return badRequest(passwordError);

      // -----------------------------------------------------------------------
      // Role resolution — invitations may grant a role; open registration is
      // always limited to an ordinary servant.
      // -----------------------------------------------------------------------
      // A client never chooses its role. A no-code leadership request is only
      // an intent; the account remains a servant until manager approval.
      const codePurpose = resolvedCode?.purpose ?? null;
      const authorizedRole = resolvedCode?.role ?? 'servant';
      if (resolvedCode && resolvedCode.churchId !== tenant.churchId) {
        return badRequest('رمز الدعوة لا يخص الكنيسة المحددة');
      }
      const invitedClassLeader = codePurpose === 'class_leader';
      const pendingClassLeaderRequest = !resolvedCode && leadershipRequestIntent;
      const isPrivileged = authorizedRole === 'admin' || authorizedRole === 'priest';
      const accountRole: 'servant' | 'admin' | 'priest' = isPrivileged
        ? (authorizedRole as 'admin' | 'priest')
        : 'servant';
      const servantRole: string = authorizedRole === 'admin'
        ? 'admin'
        : authorizedRole === 'priest'
          ? 'priest'
          : invitedClassLeader
            ? 'class_leader'
            : 'servant';

      const grades = body.grades === undefined ? [] : body.grades;

      if (
        !isPrivileged && !invitedClassLeader && !pendingClassLeaderRequest && (
          !Array.isArray(grades) ||
          (grades as unknown[]).some((grade: unknown) => typeof grade !== 'string' || !VALID_GRADES.includes(grade))
        )
      ) {
        return badRequest('الفصل أو القسم المختار غير صالح');
      }

      // A class leader owns exactly one class. An invitation fixes that class;
      // a pending request resolves it from the selected grade. The class is
      // always re-read from this tenant, never trusted from the platform row.
      let classLeaderTarget: { id: string; name: string; grade: string } | null = null;
      if (invitedClassLeader) {
        if (!resolvedCode?.classId) {
          return badRequest('دعوة قائد الفصل غير صالحة');
        }
        const invitedClass = await queryOne<{ id: string; name: string; grade: string }>(
          `SELECT "id", "name", "grade"::text AS "grade"
           FROM "classes"
           WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL AND "isActive" = true
           LIMIT 1`,
          [resolvedCode.classId, tenant.churchId],
        );
        if (!invitedClass) {
          return badRequest('الفصل المرتبط بالدعوة لم يعد متاحًا. اطلب دعوة جديدة من مسؤول الكنيسة.');
        }
        classLeaderTarget = invitedClass;
      } else if (pendingClassLeaderRequest) {
        if (!Array.isArray(grades) || grades.length !== 1 || typeof grades[0] !== 'string' || !VALID_GRADES.includes(grades[0]) || grades[0] === 'general') {
          return badRequest('اختر فصلًا واحدًا لقيادته');
        }
        await ensureDefaultClasses();
        const candidates = await query<{ id: string; name: string; grade: string }>(
          `SELECT "id", "name", "grade"::text AS "grade"
           FROM "classes"
           WHERE "churchId" = $2 AND "grade"::text = $1 AND "deletedAt" IS NULL AND "isActive" = true
           ORDER BY "createdAt" ASC, "id" ASC
           LIMIT 2`,
          [grades[0], tenant.churchId],
        );
        if (candidates.length === 0) {
          return badRequest('لا يوجد فصل متاح لهذه المرحلة');
        }
        if (candidates.length > 1) {
          return conflict('توجد أكثر من فئة لهذه المرحلة. تواصل مع المسؤول لتعيينك قائدًا.');
        }
        classLeaderTarget = candidates[0];
      }

      const assignedGrades: string[] = isPrivileged
        ? []
        : invitedClassLeader && classLeaderTarget
          ? [classLeaderTarget.grade]
          : pendingClassLeaderRequest
            ? []
            : resolvedCode && Array.isArray(grades)
              ? grades as string[]
              : [];

      const [existing, emailTakenGlobally] = await Promise.all([
        queryOne<{ id: string }>(
          `SELECT "id" FROM "users"
           WHERE lower("email") = $1 OR "phone" = $2 LIMIT 1`,
          [email, phone],
        ),
        hasGlobalEmailMembership(email),
      ]);

      if (existing || emailTakenGlobally) {
        return conflict('تعذر إكمال التسجيل بالبيانات المدخلة');
      }

      const hashedPassword = await hashPassword(password);

      // Consume the exact code that was resolved above. Consumption is one
      // atomic UPDATE restricted to this church and evaluated against the
      // database clock, so two concurrent requests can never both redeem a
      // single-use invitation.
      if (resolvedCode) {
        if (codePurpose === 'join') {
          const consumed = await consumeChurchJoinCode({
            codeId: resolvedCode.codeId,
            churchId: tenant.churchId,
            email,
            ip,
          });
          if (!consumed) {
            await releaseReservedCodes();
            return badRequest('رمز الدعوة منتهي الصلاحية أو استُنفدت مرات استخدامه');
          }
          consumedJoinCodeId = resolvedCode.codeId;
        } else if (
          codePurpose === 'admin' ||
          codePurpose === 'priest' ||
          codePurpose === 'class_leader'
        ) {
          const consumed = await consumeChurchRoleCode({
            codeId: resolvedCode.codeId,
            churchId: tenant.churchId,
            purpose: codePurpose,
            email,
            ip,
          });
          if (!consumed) {
            await releaseReservedCodes();
            return badRequest('رمز الدعوة غير صالح أو تم استخدامه من قبل');
          }
          roleCodeId = resolvedCode.codeId;
          consumedRolePurpose = codePurpose;
        }
      }

      // Email remains unverified. Registration does not mutate that status.
      const user = await queryOne<{
        id: string;
        name: string;
        email: string;
        phone: string;
        role: string;
        servantRole: string | null;
        grades: string[];
        avatar: string | null;
      }>(
        `INSERT INTO "users"
           ("id", "name", "email", "emailVerified", "isActive", "phone", "password", "role", "servantRole", "grades", "createdAt", "updatedAt")
         VALUES (uuid_generate_v4(), $1, $2, false, true, $3, $4, $5, $6, $7::users_grades_enum[], now(), now())
         RETURNING "id", "name", "email", "phone", "role", "servantRole", "grades", "avatar"`,
        [name, email, phone, hashedPassword, accountRole, servantRole, assignedGrades],
      );

      if (!user) {
        await releaseReservedCodes();
        return serverError('فشل إنشاء الحساب');
      }

      // Sync servant record immediately so the user appears in the servants directory.
      let servantRecord: { id: string; role: string } | null = null;
      let syncFailed = false;
      try {
        servantRecord = await syncServantFromUser({
          userId: user.id,
          name: user.name,
          phone: user.phone,
          email: user.email,
          role: user.role,
          servantRole: user.servantRole || undefined,
          avatar: user.avatar,
          grades: user.grades,
        });
      } catch (syncErr) {
        syncFailed = true;
        console.error('[register] servant sync error:', syncErr);
      }

      const rollbackRegistration = async () => {
        try {
          await query(
            `UPDATE "classes"
             SET "leadServantId" = NULL, "updatedAt" = now()
             WHERE "leadServantId" IN (SELECT "id" FROM "servants" WHERE "userId" = $1)`,
            [user.id],
          );
          await query(
            `DELETE FROM "class_leaders"
             WHERE "servantsId" IN (SELECT "id" FROM "servants" WHERE "userId" = $1)`,
            [user.id],
          );
          await query(
            `DELETE FROM "servants_classes"
             WHERE "servantsId" IN (SELECT "id" FROM "servants" WHERE "userId" = $1)`,
            [user.id],
          );
          await query(`DELETE FROM "servants" WHERE "userId" = $1`, [user.id]);
          await query(`DELETE FROM "users" WHERE "id" = $1`, [user.id]);
          await removeUserMembership({ churchId: tenant.churchId, userId: user.id }).catch(() => null);
        } catch (rollbackError) {
          console.error('[register] rollback error:', rollbackError);
        }
      };

      if (classLeaderTarget && (syncFailed || !servantRecord)) {
        await rollbackRegistration();
        await releaseReservedCodes();
        return serverError('تعذر استكمال تسجيل قائد الفصل. حاول مرة أخرى.');
      }

      // An invitation code already names the class and was approved by an
      // administrator when it was issued, so the new leader is assigned
      // immediately. The primary leader slot is filled only when it is free;
      // multi-leader support still records the assignment.
      if (invitedClassLeader && classLeaderTarget && servantRecord) {
        try {
          await transaction([
            {
              text: `INSERT INTO "servants_classes" ("servantsId", "classesId")
                     VALUES ($1, $2) ON CONFLICT DO NOTHING`,
              params: [servantRecord.id, classLeaderTarget.id],
            },
            {
              text: `UPDATE "classes" c
                     SET "leadServantId" = $1, "updatedAt" = now()
                     WHERE c."id" = $2 AND c."leadServantId" IS NULL
                       AND NOT EXISTS (
                         SELECT 1 FROM "classes" existing
                         WHERE existing."leadServantId" = $1 AND existing."id" <> c."id"
                       )`,
              params: [servantRecord.id, classLeaderTarget.id],
            },
            {
              text: `INSERT INTO "class_leaders" ("classId", "servantsId", "assignedBy")
                     VALUES ($1, $2, NULL)
                     ON CONFLICT ("classId", "servantsId") DO NOTHING`,
              params: [classLeaderTarget.id, servantRecord.id],
            },
          ]);
        } catch (assignmentError) {
          console.error('[register] class leader assignment failed:', assignmentError);
          await rollbackRegistration();
          await releaseReservedCodes();
          return serverError('تعذر تعيين قائد الفصل. حاول مرة أخرى.');
        }
      }

      if (pendingClassLeaderRequest && classLeaderTarget && servantRecord) {
        try {
          const leadershipRequest = await queryOne<{ id: string }>(
            `INSERT INTO "class_leadership_requests"
               ("id", "userId", "servantId", "classId", "status", "requestedAt")
             VALUES (uuid_generate_v4(), $1, $2, $3, 'pending', now())
             ON CONFLICT ("userId", "classId") WHERE "status" = 'pending' DO NOTHING
             RETURNING "id"`,
            [user.id, servantRecord.id, classLeaderTarget.id],
          );
          if (!leadershipRequest) {
            throw new Error('Class leadership request was not recorded.');
          }
        } catch (requestError) {
          console.error('[register] class leadership request creation failed:', requestError);
          await rollbackRegistration();
          await releaseReservedCodes();
          return serverError('تعذر تسجيل طلب قيادة الفصل. حاول مرة أخرى.');
        }

        try {
          await query(
            `INSERT INTO "notifications"
               ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
             SELECT uuid_generate_v4(), managers."id", 'church_announcement',
                    'طلب اعتماد قائد فصل جديد',
                    $1,
                    'class_leadership_request',
                    $2,
                    '/servants?section=class-leader-requests',
                    $3 || ':' || managers."id",
                    now()
             FROM (
               SELECT DISTINCT u."id"
               FROM "users" u
               LEFT JOIN "servants" s ON s."userId" = u."id"
               WHERE u."isActive" = true
                 AND (u."role" IN ('admin', 'priest') OR s."role" IN ('مسؤول', 'أب كاهن'))
             ) managers
             ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`,
            [`يوجد طلب جديد للانضمام كقائد فصل: ${user.name}`, classLeaderTarget.id, `class-leader-request:${user.id}:${classLeaderTarget.id}`],
          );
        } catch (notificationError) {
          console.error('[register] class leadership notification failed:', notificationError);
        }
      }

      try {
        await upsertUserMembership({
          churchId: tenant.churchId,
          userId: user.id,
          email: user.email,
          phone: user.phone,
          isActive: true,
        });
      } catch (membershipError) {
        // Login resolves the church from this index, so an account created
        // without it would be unusable. Roll the registration back instead of
        // leaving a half-provisioned member behind.
        console.error('[register] membership sync error:', membershipError);
        await rollbackRegistration();
        await releaseReservedCodes();
        return serverError('تعذر إكمال التسجيل الآن. حاول مرة أخرى لاحقًا.');
      }
      // The account and platform membership now exist, so these uses are
      // committed and a later email delivery failure must not release them.
      consumedRolePurpose = null;
      consumedJoinCodeId = null;

      const payload = {
        sub: user.id,
        role: user.role,
        name: user.name,
        email: user.email,
        tid: tenant.churchId,
      };
      const access = await getAccessContext(payload);
      const accessToken = await signAccessToken(payload);
      const refreshToken = await issueRefreshToken(user.id);
      const res = NextResponse.json({
        message: 'تم إنشاء الحساب وتسجيل الدخول بنجاح',
        user: {
          ...user,
          servantRole: access.servantRole,
          servantId: access.servantId,
          classIds: access.classIds,
          ledClassIds: access.ledClassIds ?? [],
          permissions: access.permissions,
        },
        church: { id: tenant.churchId, slug: tenant.slug, name: tenant.name },
      });

      const [accessName, accessValue, accessOptions] = accessCookie(accessToken);
      res.cookies.set(accessName, accessValue, accessOptions);
      const [refreshName, refreshValue, refreshOptions] = refreshCookie(
        refreshToken.token,
        refreshToken.expiresAt,
      );
      res.cookies.set(refreshName, refreshValue, refreshOptions);
      const [sessionName, sessionValue, sessionOptions] = sessionCookie(refreshToken.expiresAt);
      res.cookies.set(sessionName, sessionValue, sessionOptions);

      return applyTenantCookie(res, tenant.slug);
    } catch (error: unknown) {
      await releaseReservedCodes();
      console.error('Registration error:', error);
      return serverError('حدث خطأ أثناء إنشاء الحساب');
    }
    },
    { ignoreCookie: Boolean(rawChurchCode) },
  );
}
