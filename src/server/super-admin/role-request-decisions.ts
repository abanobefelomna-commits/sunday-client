import { platformQueryOne } from '../platform/db.ts';
import { recordPlatformAudit } from '../platform/audit.ts';
import {
  claimRoleRequest,
  closeRoleRequestAsRejected,
  reopenRoleRequest,
  type ClaimedRoleRequest,
} from '../platform/role-requests.ts';
import { query, queryOne } from '../db';
import { invalidateAccessContextCache } from '../middleware';
import { getTenantBySlug } from '../tenant/resolve';
import { runWithTenant } from '../tenant/context';
import { SERVANT_ROLE_LABELS, reconcileServantLeadership } from '../servants';
import { listActiveServices, upsertServiceMembership } from '../services';

/**
 * Applies a Super Admin decision on a privileged-role request to the church
 * database. This is the only place that turns a request into a role.
 *
 * Order matters: the request is claimed first (atomic, pending -> decided) so
 * two tabs cannot both apply it. If applying to the church database fails the
 * claim is released again and the request returns to the queue, so a
 * half-applied decision is never reported as done. Every step is idempotent,
 * which makes a retry safe.
 */
export type RoleDecision = 'approved' | 'rejected';

export type RoleDecisionResult =
  | { ok: true; status: RoleDecision }
  | { ok: false; code: 'ALREADY_DECIDED' | 'APPLY_FAILED' | 'APPLICANT_NOT_FOUND' | 'UNAVAILABLE' };

async function notifyApplicant(
  request: ClaimedRoleRequest,
  decision: RoleDecision,
): Promise<void> {
  try {
    const roleLabel = request.requestedRole === 'priest' ? 'أب كاهن' : 'مسؤول';
    await query(
      `INSERT INTO "notifications"
         ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
       VALUES (uuid_generate_v4(), $1, 'role_decision', $2, $3,
               'role_request', $4, '/dashboard', $5, now())
       ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`,
      [
        request.tenantUserId,
        decision === 'approved' ? 'تمت الموافقة على طلب الدور' : 'تم رفض طلب الدور',
        decision === 'approved'
          ? `تمت ترقيتك إلى دور ${roleLabel}. أعد تحميل التطبيق لتظهر الصلاحيات الجديدة.`
          : `لم تتم الموافقة على طلبك لدور ${roleLabel}. يمكنك الاستمرار كخادم.`,
        request.id,
        `role-request-decision:${request.id}`,
      ],
    );
  } catch (error) {
    console.error(
      '[role-request] applicant notification failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  }
}

async function grantRole(request: ClaimedRoleRequest): Promise<'granted' | 'missing'> {
  const user = await queryOne<{ id: string; role: string; isActive: boolean }>(
    `SELECT "id", "role", "isActive" FROM "users" WHERE "id" = $1 LIMIT 1`,
    [request.tenantUserId],
  );
  if (!user || !user.isActive) return 'missing';

  const alreadyPriest = user.role === 'priest';

  if (request.requestedRole === 'admin' && !alreadyPriest) {
    if (!request.serviceKey) throw new Error('Administrator request has no service.');
    const granted = await upsertServiceMembership({
      userId: user.id,
      serviceKey: request.serviceKey,
      role: 'admin',
      status: 'active',
      decidedBy: null,
      overwrite: true,
    });
    if (!granted && (await listActiveServices()).length > 0) {
      throw new Error('Administrator service membership was not recorded.');
    }
  }

  // A priest keeps priest access even if an administrator request is approved
  // later: a role is never downgraded by a decision.
  const finalRole: 'admin' | 'priest' = alreadyPriest ? 'priest' : request.requestedRole;
  await query(
    // Casts are required: "role" is an enum and "servantRole" is varchar, so one
    // untyped parameter for both makes PostgreSQL reject the statement.
    `UPDATE "users" SET "role" = $2::text::"users_role_enum", "servantRole" = $2::text, "updatedAt" = now()
     WHERE "id" = $1`,
    [user.id, finalRole],
  );
  const label = SERVANT_ROLE_LABELS[finalRole];
  const servant = await queryOne<{ id: string }>(
    `UPDATE "servants" SET "role" = $2, "updatedAt" = now() WHERE "userId" = $1 RETURNING "id"`,
    [user.id, label],
  );
  if (servant) await reconcileServantLeadership(servant.id, label);
  return 'granted';
}

export async function decideRoleRequest(input: {
  requestId: string;
  decision: RoleDecision;
  actorId: string | null;
  ip?: string | null;
  /** A church priest decides: there is no platform admin behind the audit row. */
  byPriest?: boolean;
}): Promise<RoleDecisionResult> {
  const auditActor = input.byPriest
    ? { actorId: null, actorType: 'system' as const }
    : { actorId: input.actorId };
  let request: ClaimedRoleRequest | null;
  try {
    request = await claimRoleRequest(input.requestId, input.decision, input.actorId);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!request) return { ok: false, code: 'ALREADY_DECIDED' };

  const church = await platformQueryOne<{ slug: string }>(
    `SELECT "slug" FROM "churches" WHERE "id" = $1 AND "status" <> 'archived' LIMIT 1`,
    [request.churchId],
  );

  let outcome: 'done' | 'missing' = 'done';
  try {
    const tenant = church ? await getTenantBySlug(church.slug) : null;
    if (!tenant) throw new Error('Church database is not reachable.');

    outcome = await runWithTenant(tenant, async () => {
      if (input.decision === 'approved') {
        const result = await grantRole(request!);
        if (result === 'missing') return 'missing' as const;
        invalidateAccessContextCache(request!.tenantUserId);
      }
      await notifyApplicant(request!, input.decision);
      return 'done' as const;
    });
  } catch (error) {
    console.error(
      '[role-request] apply failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    await reopenRoleRequest(request.id).catch(() => null);
    return { ok: false, code: 'APPLY_FAILED' };
  }

  if (outcome === 'missing') {
    await closeRoleRequestAsRejected(request.id).catch(() => null);
    await recordPlatformAudit({
      ...auditActor,
      action: 'role_request.applicant_missing',
      entityType: 'role_request',
      entityId: request.id,
      ip: input.ip ?? null,
      after: { churchId: request.churchId, requestedRole: request.requestedRole, decidedBy: input.actorId },
    });
    return { ok: false, code: 'APPLICANT_NOT_FOUND' };
  }

  await recordPlatformAudit({
    ...auditActor,
    action: input.decision === 'approved' ? 'role_request.approved' : 'role_request.rejected',
    entityType: 'role_request',
    entityId: request.id,
    ip: input.ip ?? null,
    after: {
      churchId: request.churchId,
      requestedRole: request.requestedRole,
      serviceKey: request.serviceKey,
      decidedBy: input.actorId,
    },
  });
  return { ok: true, status: input.decision };
}
