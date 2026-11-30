import { query, queryOne } from './db';
import { claimClassLeadership } from './servants';

/**
 * Claim the class-leadership slot recorded at registration.
 *
 * Registration records the intent, but the slot is taken only after the account
 * proves ownership of its email or phone. An unverified registration therefore
 * cannot block a class, and a verified leader still ends up leading it.
 * Failures are non-fatal: an administrator can always assign the class.
 */
export async function claimPendingClassLeadership(userId: string): Promise<boolean> {
  const user = await queryOne<{ servantRole: string | null; grades: string[] }>(
    `SELECT "servantRole", "grades" FROM "users" WHERE "id" = $1 LIMIT 1`,
    [userId],
  );

  if (!user || user.servantRole !== 'class_leader') return false;
  if (!Array.isArray(user.grades) || user.grades.length !== 1) return false;

  const servant = await queryOne<{ id: string }>(
    `SELECT "id" FROM "servants" WHERE "userId" = $1 LIMIT 1`,
    [userId],
  );
  if (!servant) return false;

  // Never take a second class on a later sign-in: the slot is only filled once.
  const alreadyLeading = await queryOne<{ id: string }>(
    `SELECT "id" FROM "classes" WHERE "leadServantId" = $1 LIMIT 1`,
    [servant.id],
  );
  if (alreadyLeading) return false;

  const candidates = await query<{ id: string; leadServantId: string | null }>(
    `SELECT "id", "leadServantId"
     FROM "classes"
     WHERE "grade"::text = $1
     ORDER BY "createdAt" ASC, "id" ASC
     LIMIT 2`,
    [user.grades[0]],
  );

  // Ambiguous or already-occupied: never guess, let an administrator decide.
  if (candidates.length !== 1 || candidates[0].leadServantId) return false;

  return claimClassLeadership(servant.id, candidates[0].id);
}
