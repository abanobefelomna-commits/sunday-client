import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { getAuthUser, getAccessContext, jsonResponse, forbidden, unauthorized, serverError, notFound, badRequest } from '@/src/server/middleware';
import { platformQuery, platformQueryOne, platformTransaction } from '@/src/server/platform/db';
import { generateChurchCode } from '@/src/server/platform/churches';
import { churchCodeUsageAvailable } from '@/src/server/platform/church-code-redemption';
import { canManagePrivilegedServants } from '@/src/server/access';
import { getDb } from '@/src/server/db';
import { recordAudit } from '@/src/server/audit';
import { getRequestIp } from '@/src/server/security';
import { notifyChurchCodeRecipients } from '@/src/server/church-code-notifications';

const CODE_PURPOSES = new Set(['join', 'admin', 'priest'] as const);
type CodePurpose = 'join' | 'admin' | 'priest';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    if (!access.privileged) {
      return forbidden('إدارة رمز الكنيسة متاحة للمسؤول والكاهن فقط');
    }

    const { churchId, name } = requireTenantContext();
    const usage = await churchCodeUsageAvailable();
    const row = await platformQueryOne<{
      code: string;
      revoked: boolean;
      expiresAt: string | null;
      createdAt: Date;
    }>(
      `SELECT "code", "revoked", "expiresAt", "createdAt"
       FROM "church_codes"
       WHERE "churchId" = $1 AND "purpose" = 'join' AND "revoked" = false
         AND ("expiresAt" IS NULL OR "expiresAt" > now())
         ${usage ? 'AND ("maxUses" IS NULL OR "usedCount" < "maxUses")' : ''}
       ORDER BY "createdAt" DESC
       LIMIT 1`,
      [churchId],
    );

    const roleCodes = canManagePrivilegedServants(access)
      ? await platformQuery<{
          id: string;
          purpose: 'admin' | 'priest';
          codePrefix: string;
          expiresAt: string | null;
          createdAt: Date;
          maxUses: number | null;
          usedCount: number;
          revoked: boolean;
        }>(
          `SELECT "id", "purpose", left("code", 5) AS "codePrefix",
                  "expiresAt", "createdAt", "revoked"
                  ${usage ? ', "maxUses", "usedCount"' : ', 1::integer AS "maxUses", CASE WHEN "revoked" = true THEN 1 ELSE 0 END::integer AS "usedCount"'}
           FROM "church_codes"
           WHERE "churchId" = $1 AND "purpose" IN ('admin', 'priest')
           ORDER BY "createdAt" DESC
           LIMIT 20`,
          [churchId],
        )
      : [];

    if (!row) {
      return jsonResponse({
        churchId,
        churchName: name,
        code: null,
        roleCodes,
        message: 'لا يوجد رمز فعّال لهذه الكنيسة.',
      });
    }

    return jsonResponse({
      churchId,
      churchName: name,
      code: row.code,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      roleCodes,
    });
  } catch (error: unknown) {
    console.error('Get church code error:', error);
    return serverError('فشل جلب رمز الكنيسة');
  }
}

async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    if (!access.privileged) {
      return forbidden('إدارة رمز الكنيسة متاحة للمسؤول والكاهن فقط');
    }

    const body = await req.json().catch(() => ({})) as {
      purpose?: unknown;
      action?: unknown;
      expiresInHours?: unknown;
    };
    const purpose: CodePurpose = typeof body.purpose === 'string' && CODE_PURPOSES.has(body.purpose as CodePurpose)
      ? (body.purpose as CodePurpose)
      : 'join';
    if (body.purpose !== undefined && body.purpose !== purpose) {
      return badRequest('نوع رمز الدعوة غير صالح');
    }

    if (purpose !== 'join' && !canManagePrivilegedServants(access)) {
      return forbidden('إصدار رموز الأدوار متاح للمسؤول والكاهن المخوّلين فقط');
    }

    const action = body.action === 'issue' || body.action === 'rotate'
      ? body.action
      : purpose === 'join'
        ? 'rotate'
        : 'issue';

    const rawHours = body.expiresInHours === undefined ? 24 : Number(body.expiresInHours);
    if (!Number.isFinite(rawHours) || rawHours < 1 || rawHours > 168) {
      return badRequest('مدة صلاحية الرمز يجب أن تكون بين ساعة و168 ساعة');
    }
    const expiresInHours = Math.floor(rawHours);

    const { churchId, name } = requireTenantContext();
    const existing = await platformQueryOne<{ id: string }>(
      `SELECT "id" FROM "churches" WHERE "id" = $1 AND "status" = 'active' LIMIT 1`,
      [churchId],
    );
    if (!existing) return notFound('الكنيسة غير موجودة');

    const usage = await churchCodeUsageAvailable();
    const maxUses = purpose === 'join' ? 100 : 1;
    const newCode = generateChurchCode();
    const insertSql = usage
      ? `INSERT INTO "church_codes"
           ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "createdBy", "createdAt", "updatedAt")
         VALUES (uuid_generate_v4(), $1, $2, $3, false, now() + ($4 || ' hours')::interval, $5, 0, $6, now(), now())`
      : `INSERT INTO "church_codes"
           ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "createdAt", "updatedAt")
         VALUES (uuid_generate_v4(), $1, $2, $3, false, now() + ($4 || ' hours')::interval, now(), now())`;
    const insertParams = usage
      ? [churchId, newCode, purpose, String(expiresInHours), maxUses, auth.sub]
      : [churchId, newCode, purpose, String(expiresInHours)];

    if (purpose === 'join' || action === 'rotate') {
      await platformTransaction([
        purpose === 'join'
          ? {
              text: `UPDATE "church_codes"
                     SET "revoked" = true, ${usage ? '"revokedAt" = COALESCE("revokedAt", now()), ' : ''}"updatedAt" = now()
                     WHERE "churchId" = $1 AND "purpose" = 'join' AND "revoked" = false`,
              params: [churchId],
            }
          : {
              text: `UPDATE "church_codes"
                     SET "revoked" = true, ${usage ? '"revokedAt" = COALESCE("revokedAt", now()), ' : ''}"updatedAt" = now()
                     WHERE "churchId" = $1 AND "purpose" = $2 AND "revoked" = false`,
              params: [churchId, purpose],
            },
        {
          text: insertSql,
          params: insertParams,
        },
      ]);
    } else {
      try {
        await platformQuery(insertSql, insertParams);
      } catch (err: unknown) {
        const pgCode = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
        if (pgCode === '23505') {
          await platformTransaction([
            {
              text: `UPDATE "church_codes"
                     SET "revoked" = true, ${usage ? '"revokedAt" = COALESCE("revokedAt", now()), ' : ''}"updatedAt" = now()
                     WHERE "churchId" = $1 AND "purpose" = $2 AND "revoked" = false`,
              params: [churchId, purpose],
            },
            { text: insertSql, params: insertParams },
          ]);
        } else {
          throw err;
        }
      }
    }

    await recordAudit({
      actorId: auth.sub,
      action: purpose === 'join' ? 'church_join_code.rotated' : `church_${purpose}_code.issued`,
      entityType: 'church_code',
      entityId: churchId,
      ip: getRequestIp(req),
      after: { churchId, purpose, maxUses, expiresInHours },
    });

    if (purpose === 'join') {
      // Notify privileged users so the renewed code reaches everyone who may
      // invite servants. A notification failure must not undo the rotation.
      try {
        await notifyChurchCodeRecipients(getDb(), {
          code: newCode,
          churchName: name,
          churchId,
        });
      } catch (notifyError) {
        console.error('Church code notification failed after rotation:', notifyError);
      }
    }

    return jsonResponse({
      churchId,
      churchName: name,
      purpose,
      code: newCode,
      expiresInHours,
      maxUses: usage ? maxUses : 1,
      message: purpose === 'join'
        ? 'تم إنشاء رمز دعوة جديد صالح لمدة 24 ساعة. الرمز القديم أصبح غير صالح.'
        : 'تم إنشاء رمز دعوة خاص بدور واحد صالح لمدة 24 ساعة ويُستخدم مرة واحدة.',
    });
  } catch (error: unknown) {
    console.error('Regenerate church code error:', error);
    return serverError('تعذر تجديد رمز الكنيسة');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
