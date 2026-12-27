import { query } from './db';
import { notifySuperAdminRoleRequested } from './platform/super-admin-notifications';

/**
 * Who hears about a new administrator or priest request. The church's priests
 * decide their own church's requests; the Super Admin is only involved when the
 * church has no active priest account yet (for example its first priest).
 *
 * Must run inside the church's tenant context.
 */
export async function notifyRoleRequestReviewers(input: {
  churchId: string;
  churchName: string;
  requestId: string;
  applicantId: string;
  applicantName: string;
  requestedRole: 'admin' | 'priest';
}): Promise<'priest' | 'super_admin'> {
  const roleLabel = input.requestedRole === 'priest' ? 'أب كاهن' : 'مسؤول';
  try {
    const priests = await query<{ id: string }>(
      `SELECT "id" FROM "users" WHERE "role" = 'priest' AND "isActive" = true AND "id" <> $1`,
      [input.applicantId],
    );
    if (priests.length > 0) {
      await query(
        `INSERT INTO "notifications"
           ("id", "userId", "type", "title", "body", "entityType", "entityId", "link", "dedupeKey", "createdAt")
         SELECT uuid_generate_v4(), u."id", 'church_announcement', $1, $2, 'role_request', $3,
                '/servants?section=role-requests', $4 || ':' || u."id", now()
         FROM "users" u
         WHERE u."role" = 'priest' AND u."isActive" = true AND u."id" <> $5
         ON CONFLICT ("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL DO NOTHING`,
        [
          `طلب دور ${roleLabel}`,
          `${input.applicantName} يطلب دور ${roleLabel}. راجع الطلب من صفحة الخدام.`,
          input.requestId,
          `role-request:${input.requestId}`,
          input.applicantId,
        ],
      );
      return 'priest';
    }
  } catch (error) {
    // Never lose a request because a notification failed.
    console.error('[role-request] priest notification failed:', error instanceof Error ? error.name : 'UnknownError');
  }
  await notifySuperAdminRoleRequested(input);
  return 'super_admin';
}
