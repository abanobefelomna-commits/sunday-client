import { randomUUID } from 'node:crypto';
import { withTenant } from '@/src/server/tenant/route';
import { requireTenantContext } from '@/src/server/tenant/context';
import { getAuthUser, getAccessContext, jsonResponse, forbidden, unauthorized, serverError, notFound, badRequest } from '@/src/server/middleware';
import { platformQueryOne, platformTransaction } from '@/src/server/platform/db';
import { generateChurchCode } from '@/src/server/platform/churches';
import { churchCodeUsageAvailable } from '@/src/server/platform/church-code-redemption';
import { getDb } from '@/src/server/db';
import { recordAudit } from '@/src/server/audit';
import { getRequestIp, requireSameOrigin } from '@/src/server/security';
import { notifyChurchCodeRecipients } from '@/src/server/church-code-notifications';
import { notifySuperAdminMembershipCodeGenerated } from '@/src/server/platform/super-admin-notifications';

function canManageChurchMembership(access: { role: string; servantRole: string | null }): boolean {
  return (
    access.role === 'admin' ||
    access.role === 'priest' ||
    access.servantRole === 'مسؤول' ||
    access.servantRole === 'أب كاهن'
  );
}

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    if (!canManageChurchMembership(access)) {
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

    if (!row) {
      return jsonResponse({
        churchId,
        churchName: name,
        code: null,
        message: 'لا يوجد رمز فعّال لهذه الكنيسة.',
      });
    }

    return jsonResponse({
      churchId,
      churchName: name,
      code: row.code,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    });
  } catch (error: unknown) {
    console.error('Get church code error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب رمز الكنيسة');
  }
}

async function POSTHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    if (!canManageChurchMembership(access)) {
      return forbidden('إدارة رمز الكنيسة متاحة للمسؤول والكاهن فقط');
    }

    const body = await req.json().catch(() => ({})) as {
      expiresInHours?: unknown;
    };
    if (Object.hasOwn(body, 'purpose') || Object.hasOwn(body, 'action')) {
      return badRequest('نوع رمز الدعوة غير صالح');
    }

    const rawHours = body.expiresInHours === undefined ? 720 : Number(body.expiresInHours);
    if (!Number.isFinite(rawHours) || rawHours < 1 || rawHours > 8760) {
      return badRequest('مدة صلاحية الرمز يجب أن تكون بين ساعة وسنة');
    }
    const expiresInHours = Math.floor(rawHours);

    const { churchId, name } = requireTenantContext();
    const existing = await platformQueryOne<{ id: string }>(
      `SELECT "id" FROM "churches" WHERE "id" = $1 AND "status" = 'active' LIMIT 1`,
      [churchId],
    );
    if (!existing) return notFound('الكنيسة غير موجودة');

    const usage = await churchCodeUsageAvailable();
    const newCode = generateChurchCode();
    const newCodeId = randomUUID();
    const insertSql = usage
      ? `INSERT INTO "church_codes"
           ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "maxUses", "usedCount", "createdBy", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'join', false, now() + ($4 || ' hours')::interval, NULL, 0, $5, now(), now())
         RETURNING "expiresAt"`
      : `INSERT INTO "church_codes"
           ("id", "churchId", "code", "purpose", "revoked", "expiresAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, 'join', false, now() + ($4 || ' hours')::interval, now(), now())
         RETURNING "expiresAt"`;
    const insertParams = usage
      ? [newCodeId, churchId, newCode, String(expiresInHours), auth.sub]
      : [newCodeId, churchId, newCode, String(expiresInHours)];

    const [, , insertedRows] = await platformTransaction<{ expiresAt: Date }>([
      {
        text: `SELECT "id" FROM "churches" WHERE "id" = $1 AND "status" = 'active' FOR UPDATE`,
        params: [churchId],
      },
      {
        text: `UPDATE "church_codes"
               SET "revoked" = true, ${usage ? '"revokedAt" = COALESCE("revokedAt", now()), ' : ''}"updatedAt" = now()
               WHERE "churchId" = $1 AND "purpose" = 'join' AND "revoked" = false`,
        params: [churchId],
      },
      { text: insertSql, params: insertParams },
    ]);
    const expiresAt = insertedRows?.[0]?.expiresAt;
    if (!expiresAt) throw new Error('Membership code rotation did not return an expiration.');

    await recordAudit({
      actorId: auth.sub,
      action: 'church_join_code.rotated',
      entityType: 'church_code',
      entityId: churchId,
      ip: getRequestIp(req),
      after: { churchId, purpose: 'join', reusable: true, expiresInHours },
    });

    // Notify privileged users so the renewed code reaches everyone who may
    // invite servants. A notification failure must not undo the rotation.
    try {
      await notifyChurchCodeRecipients(getDb(), {
        codeId: newCodeId,
        churchName: name,
        churchId,
      });
    } catch (notifyError) {
      console.error('Church code notification failed after rotation:', notifyError instanceof Error ? notifyError.name : 'UnknownError');
    }

    // Super Admin is notified in-app that a new membership code exists. The
    // payload contains no code; the dashboard reveals it on demand.
    try {
      await notifySuperAdminMembershipCodeGenerated({
        churchId,
        churchName: name,
        codeId: newCodeId,
      });
    } catch (notifyError) {
      console.error('Super admin membership notification failed after rotation:', notifyError instanceof Error ? notifyError.name : 'UnknownError');
    }

    return jsonResponse({
      churchId,
      churchName: name,
      code: newCode,
      expiresInHours,
      expiresAt,
      maxUses: null,
      message: 'تم إنشاء رمز انضمام مشترك صالح حتى انتهاء مدته. الرمز السابق أصبح غير صالح.',
    });
  } catch (error: unknown) {
    console.error('Regenerate church code error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('تعذر تجديد رمز الكنيسة');
  }
}

async function DELETEHandler(req: Request) {
  const originError = requireSameOrigin(req);
  if (originError) return originError;

  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();
    const access = await getAccessContext(auth);
    if (!canManageChurchMembership(access)) {
      return forbidden('Church membership code management is available only to church administrators and priests.');
    }

    const { churchId } = requireTenantContext();
    const usage = await churchCodeUsageAvailable();
    const revoked = await platformQueryOne<{ id: string }>(
      `UPDATE "church_codes"
       SET "revoked" = true,
           ${usage ? '"revokedAt" = COALESCE("revokedAt", now()), ' : ''}
           "updatedAt" = now()
       WHERE "churchId" = $1 AND "purpose" = 'join' AND "revoked" = false
       RETURNING "id"`,
      [churchId],
    );
    if (!revoked) return notFound('There is no active church membership code to revoke.');

    await recordAudit({
      actorId: auth.sub,
      action: 'church_membership_code.revoked',
      entityType: 'church_code',
      entityId: revoked.id,
      ip: getRequestIp(req),
      after: { churchId, purpose: 'join' },
    });

    return jsonResponse({ success: true, message: 'The membership code was revoked. Existing members are not affected.' });
  } catch (error: unknown) {
    console.error('Revoke church membership code failed:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('Unable to revoke the church membership code.');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
export const DELETE = withTenant(DELETEHandler);
