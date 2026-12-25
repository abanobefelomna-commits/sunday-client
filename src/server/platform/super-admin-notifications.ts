import { platformQuery, platformQueryOne } from './db.ts';

/**
 * Super Admin in-app notifications.
 *
 * Notifications deliberately carry IDs, names, and counts only. They are never
 * used to transport a registration code: the Super Admin reveals full codes
 * through the authenticated, no-store dashboard endpoint instead.
 */
export interface SuperAdminNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}

let tableSupportPromise: Promise<boolean> | null = null;

export function resetSuperAdminNotificationSupportForTests(): void {
  tableSupportPromise = null;
}

async function tableExists(): Promise<boolean> {
  try {
    const row = await platformQueryOne<{ present: boolean }>(
      `SELECT to_regclass('super_admin_notifications') IS NOT NULL AS "present"`,
    );
    return Boolean(row?.present);
  } catch {
    return false;
  }
}

function supported(): Promise<boolean> {
  if (!tableSupportPromise) tableSupportPromise = tableExists();
  return tableSupportPromise;
}

/** Best-effort; a notification failure must never fail code generation. */
export async function notifySuperAdminMembershipCodeGenerated(input: {
  churchId: string;
  churchName: string;
  codeId: string;
}): Promise<boolean> {
  if (!(await supported())) return false;
  try {
    const churchName = input.churchName.trim().slice(0, 180) || 'a church';
    const rows = await platformQuery<{ id: string }>(
      `INSERT INTO "super_admin_notifications"
         ("id", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
       VALUES (uuid_generate_v4(), 'membership_code_generated', $1, $2,
               'church_code', $3, '/super-admin/dashboard#church-codes', $4, now())
       ON CONFLICT ("dedupeKey") DO NOTHING
       RETURNING "id"`,
      [
        `Membership code generated — ${churchName}`,
        `A reusable membership code is active for ${churchName}. Open the Super Admin dashboard to review, reveal, rotate, or revoke it. The code itself is not included in this notification.`,
        input.codeId,
        `membership-code:${input.churchId}:${input.codeId}`,
      ],
    );
    return rows.length > 0;
  } catch (error) {
    console.error(
      '[super-admin-notifications] insert failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return false;
  }
}

/** Best-effort; carries the request id, names and role only. */
export async function notifySuperAdminRoleRequested(input: {
  churchId: string;
  churchName: string;
  requestId: string;
  applicantName: string;
  requestedRole: 'admin' | 'priest';
}): Promise<boolean> {
  if (!(await supported())) return false;
  try {
    const churchName = input.churchName.trim().slice(0, 120) || 'a church';
    const applicant = input.applicantName.trim().slice(0, 80) || 'A member';
    const roleLabel = input.requestedRole === 'priest' ? 'priest' : 'administrator';
    const rows = await platformQuery<{ id: string }>(
      `INSERT INTO "super_admin_notifications"
         ("id", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
       VALUES (uuid_generate_v4(), 'role_requested', $1, $2,
               'role_request', $3, '/super-admin/dashboard#role-requests', $4, now())
       ON CONFLICT ("dedupeKey") DO NOTHING
       RETURNING "id"`,
      [
        `Role request — ${churchName}`,
        `${applicant} asked to become ${roleLabel} in ${churchName}. Review it in the Super Admin dashboard.`,
        input.requestId,
        `role-request:${input.requestId}`,
      ],
    );
    return rows.length > 0;
  } catch (error) {
    console.error(
      '[super-admin-notifications] role request insert failed:',
      error instanceof Error ? error.name : 'UnknownError',
    );
    return false;
  }
}

export async function listSuperAdminNotifications(limit = 20): Promise<{
  data: SuperAdminNotification[];
  unread: number;
}> {
  if (!(await supported())) return { data: [], unread: 0 };
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 50);
  const [data, unreadRow] = await Promise.all([
    platformQuery<SuperAdminNotification>(
      `SELECT "id", "type", "title", "body", "link", "readAt", "createdAt"
       FROM "super_admin_notifications"
       ORDER BY "createdAt" DESC
       LIMIT $1`,
      [safeLimit],
    ),
    platformQueryOne<{ unread: number }>(
      `SELECT COUNT(*)::int AS "unread" FROM "super_admin_notifications" WHERE "readAt" IS NULL`,
    ),
  ]);
  return { data, unread: unreadRow?.unread ?? 0 };
}

export async function markSuperAdminNotificationsRead(id?: string | null): Promise<number> {
  if (!(await supported())) return 0;
  if (id) {
    const rows = await platformQuery<{ id: string }>(
      `UPDATE "super_admin_notifications" SET "readAt" = COALESCE("readAt", now())
       WHERE "id" = $1 AND "readAt" IS NULL RETURNING "id"`,
      [id],
    );
    return rows.length;
  }
  const rows = await platformQuery<{ id: string }>(
    `UPDATE "super_admin_notifications" SET "readAt" = now()
     WHERE "readAt" IS NULL RETURNING "id"`,
  );
  return rows.length;
}
