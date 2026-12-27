import { platformQuery, platformQueryOne } from './db.ts';

/**
 * Requests for the administrator or priest role.
 *
 * A member who asks for a privileged role is created as an ordinary servant;
 * the request lives here, in the central platform database, so the Super Admin
 * can review requests from every church in one place. Nothing in this module
 * grants a role: approval is applied to the church database by
 * `super-admin/role-request-decisions.ts`.
 */
export type RoleRequestRole = 'admin' | 'priest';
export type RoleRequestStatus = 'pending' | 'approved' | 'rejected';

export const ROLE_REQUEST_SERVICE_KEYS = ['sunday_school', 'preparatory', 'secondary'] as const;
export type RoleRequestServiceKey = (typeof ROLE_REQUEST_SERVICE_KEYS)[number];

export interface RoleRequestRecord {
  id: string;
  churchId: string;
  churchName: string;
  churchSlug: string;
  tenantUserId: string;
  applicantName: string;
  applicantEmail: string | null;
  requestedRole: RoleRequestRole;
  serviceKey: RoleRequestServiceKey | null;
  status: RoleRequestStatus;
  decidedAt: Date | null;
  createdAt: Date;
}

export interface ClaimedRoleRequest {
  id: string;
  churchId: string;
  tenantUserId: string;
  applicantName: string;
  applicantEmail: string | null;
  requestedRole: RoleRequestRole;
  serviceKey: RoleRequestServiceKey | null;
}

export function isRoleRequestRole(value: unknown): value is RoleRequestRole {
  return value === 'admin' || value === 'priest';
}

export function isRoleRequestServiceKey(value: unknown): value is RoleRequestServiceKey {
  return (
    typeof value === 'string' &&
    (ROLE_REQUEST_SERVICE_KEYS as readonly string[]).includes(value)
  );
}

let supportPromise: Promise<boolean> | null = null;
let supportCheckedAt = 0;
/** Short cache: a migration applied while the server runs must be noticed. */
const SUPPORT_TTL_MS = 30_000;

export function resetRoleRequestSupportForTests(): void {
  supportPromise = null;
  supportCheckedAt = 0;
}

async function tableExists(): Promise<boolean> {
  try {
    const row = await platformQueryOne<{ present: boolean }>(
      `SELECT to_regclass('privileged_role_requests') IS NOT NULL AS "present"`,
    );
    return Boolean(row?.present);
  } catch {
    return false;
  }
}

/** True once platform migration 021 has been applied. */
export function roleRequestsSupported(): Promise<boolean> {
  const now = Date.now();
  if (!supportPromise || now - supportCheckedAt > SUPPORT_TTL_MS) {
    supportCheckedAt = now;
    supportPromise = tableExists();
  }
  return supportPromise;
}

export type CreateRoleRequestResult =
  | { ok: true; id: string; created: boolean }
  | { ok: false; code: 'ROLE_REQUESTS_UNAVAILABLE' | 'INVALID_ROLE_REQUEST' | 'CHURCH_NOT_FOUND' };

/**
 * Record a pending request. Repeating it for the same member, role and service
 * reuses the open request instead of creating a duplicate.
 */
export async function createRoleRequest(input: {
  churchId: string;
  tenantUserId: string;
  applicantName: string;
  applicantEmail?: string | null;
  requestedRole: RoleRequestRole;
  serviceKey: RoleRequestServiceKey | null;
}): Promise<CreateRoleRequestResult> {
  if (!isRoleRequestRole(input.requestedRole)) {
    return { ok: false, code: 'INVALID_ROLE_REQUEST' };
  }
  if (input.requestedRole === 'admin' && !isRoleRequestServiceKey(input.serviceKey)) {
    return { ok: false, code: 'INVALID_ROLE_REQUEST' };
  }
  if (input.requestedRole === 'priest' && input.serviceKey !== null) {
    return { ok: false, code: 'INVALID_ROLE_REQUEST' };
  }
  if (!(await roleRequestsSupported())) {
    return { ok: false, code: 'ROLE_REQUESTS_UNAVAILABLE' };
  }

  const name = input.applicantName.trim().slice(0, 160) || 'Member';
  const email = input.applicantEmail?.trim().toLowerCase().slice(0, 254) || null;

  const inserted = await platformQueryOne<{ id: string }>(
    `INSERT INTO "privileged_role_requests"
       ("churchId", "tenantUserId", "applicantName", "applicantEmail", "requestedRole", "serviceKey")
     SELECT c."id", $2::uuid, $3::text, $4::text, $5::text, $6::text
     FROM "churches" c
     WHERE c."id" = $1 AND c."status" <> 'archived'
     ON CONFLICT DO NOTHING
     RETURNING "id"`,
    [input.churchId, input.tenantUserId, name, email, input.requestedRole, input.serviceKey],
  );
  if (inserted) return { ok: true, id: inserted.id, created: true };

  const open = await platformQueryOne<{ id: string }>(
    `SELECT "id" FROM "privileged_role_requests"
     WHERE "churchId" = $1 AND "tenantUserId" = $2 AND "requestedRole" = $3
       AND COALESCE("serviceKey", '') = COALESCE($4::text, '')
       AND "status" = 'pending'
     LIMIT 1`,
    [input.churchId, input.tenantUserId, input.requestedRole, input.serviceKey],
  );
  if (open) return { ok: true, id: open.id, created: false };
  return { ok: false, code: 'CHURCH_NOT_FOUND' };
}

export async function listRoleRequests(
  options: { status?: RoleRequestStatus | 'all'; limit?: number } = {},
): Promise<{ data: RoleRequestRecord[]; pending: number }> {
  if (!(await roleRequestsSupported())) return { data: [], pending: 0 };
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), 200);
  const status = options.status && options.status !== 'all' ? options.status : null;

  const [data, pendingRow] = await Promise.all([
    platformQuery<RoleRequestRecord>(
      `SELECT r."id", r."churchId", c."name" AS "churchName", c."slug" AS "churchSlug",
              r."tenantUserId", r."applicantName", r."applicantEmail",
              r."requestedRole", r."serviceKey", r."status", r."decidedAt", r."createdAt"
       FROM "privileged_role_requests" r
       JOIN "churches" c ON c."id" = r."churchId"
       WHERE c."status" <> 'archived'
         AND ($1::text IS NULL OR r."status" = $1)
       ORDER BY (r."status" = 'pending') DESC, r."createdAt" DESC
       LIMIT $2`,
      [status, limit],
    ),
    platformQueryOne<{ pending: number }>(
      `SELECT COUNT(*)::int AS "pending"
       FROM "privileged_role_requests" r
       JOIN "churches" c ON c."id" = r."churchId"
       WHERE r."status" = 'pending' AND c."status" <> 'archived'`,
    ),
  ]);
  return { data, pending: pendingRow?.pending ?? 0 };
}

/** The queue a church priest sees: this church only. */
export async function listPendingRoleRequestsForChurch(
  churchId: string,
): Promise<Array<Pick<RoleRequestRecord, 'id' | 'tenantUserId' | 'applicantName' | 'applicantEmail' | 'requestedRole' | 'serviceKey' | 'createdAt'>>> {
  if (!(await roleRequestsSupported())) return [];
  return platformQuery(
    `SELECT "id", "tenantUserId", "applicantName", "applicantEmail", "requestedRole", "serviceKey", "createdAt"
     FROM "privileged_role_requests"
     WHERE "churchId" = $1 AND "status" = 'pending'
     ORDER BY "createdAt" ASC
     LIMIT 100`,
    [churchId],
  );
}

/**
 * Ownership check before a priest decides: the request is pending, belongs to
 * their church and is not their own. A request never changes church, so this
 * stays true until it is claimed.
 */
export async function isPendingRoleRequestOfChurch(
  id: string,
  churchId: string,
  deciderUserId: string,
): Promise<boolean> {
  if (!(await roleRequestsSupported())) return false;
  const row = await platformQueryOne<{ id: string }>(
    `SELECT "id" FROM "privileged_role_requests"
     WHERE "id" = $1 AND "churchId" = $2 AND "tenantUserId" <> $3 AND "status" = 'pending'
     LIMIT 1`,
    [id, churchId, deciderUserId],
  );
  return Boolean(row);
}

/**
 * Atomically take a pending request. Two Super Admin tabs deciding the same
 * request cannot both win: only the update that still sees `pending` returns a
 * row.
 */
export async function claimRoleRequest(
  id: string,
  status: 'approved' | 'rejected',
  decidedBy: string | null,
): Promise<ClaimedRoleRequest | null> {
  if (!(await roleRequestsSupported())) return null;
  return platformQueryOne<ClaimedRoleRequest>(
    `UPDATE "privileged_role_requests"
     SET "status" = $2, "decidedBy" = $3, "decidedAt" = now()
     WHERE "id" = $1 AND "status" = 'pending'
     RETURNING "id", "churchId", "tenantUserId", "applicantName", "applicantEmail",
               "requestedRole", "serviceKey"`,
    [id, status, decidedBy ? decidedBy.slice(0, 80) : null],
  );
}

/** Put a claimed request back in the queue after a failed or partial apply. */
export async function reopenRoleRequest(id: string): Promise<void> {
  await platformQuery(
    `UPDATE "privileged_role_requests"
     SET "status" = 'pending', "decidedBy" = NULL, "decidedAt" = NULL
     WHERE "id" = $1 AND "status" IN ('approved', 'rejected')`,
    [id],
  );
}

/** Close a claimed request as rejected when it can never be applied. */
export async function closeRoleRequestAsRejected(id: string): Promise<void> {
  await platformQuery(
    `UPDATE "privileged_role_requests" SET "status" = 'rejected'
     WHERE "id" = $1 AND "status" = 'approved'`,
    [id],
  );
}
