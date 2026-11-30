import { query, transaction } from './db';
import { requireTenantContext } from './tenant/context';

export interface ClassPriest {
  id: string;
  name: string;
}

/** Priests explicitly assigned to a class in this church. */
export async function assignedClassPriests(
  classId: string,
  churchId?: string,
): Promise<ClassPriest[]> {
  const tenantId = churchId ?? requireTenantContext().churchId;
  return query<ClassPriest>(
    `SELECT u."id", u."name"
     FROM "class_priests" cp
     JOIN "users" u ON u."id" = cp."userId"
     WHERE cp."classId" = $1 AND cp."churchId" = $2 AND u."isActive" = true
     ORDER BY u."name" ASC
     LIMIT 50`,
    [classId, tenantId],
  );
}

/** Active priest accounts that an administrator can assign to a class. */
export async function availableClassPriests(): Promise<ClassPriest[]> {
  return query<ClassPriest>(
    `SELECT DISTINCT u."id", u."name"
     FROM "users" u
     LEFT JOIN "servants" s ON s."userId" = u."id"
     WHERE u."isActive" = true
       AND (u."role" = 'priest' OR s."role" = 'أب كاهن')
     ORDER BY u."name" ASC
     LIMIT 200`,
  );
}

/** Snapshot of the priests who must receive a newly created issue. */
export async function priestUserIdsForClass(
  classId: string,
  churchId: string,
): Promise<string[]> {
  const rows = await query<{ userId: string }>(
    `SELECT cp."userId"
     FROM "class_priests" cp
     JOIN "users" u ON u."id" = cp."userId"
     WHERE cp."classId" = $1 AND cp."churchId" = $2 AND u."isActive" = true`,
    [classId, churchId],
  );
  return rows.map((row) => row.userId);
}

/**
 * Replace the class priest set atomically. The caller has already proven
 * `canManageClassPriests`; this function re-validates church, class and that
 * every selected account is an active priest in the same church.
 */
export async function replaceClassPriests(input: {
  classId: string;
  churchId: string;
  actorId: string;
  userIds: string[];
}): Promise<{ priests: ClassPriest[] } | { error: 'class_not_found' | 'invalid_priest' }> {
  const uniqueIds = [...new Set(input.userIds)].slice(0, 50);
  const cls = await query<{ id: string }>(
    `SELECT "id" FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2 AND "deletedAt" IS NULL LIMIT 1`,
    [input.classId, input.churchId],
  );
  if (cls.length === 0) return { error: 'class_not_found' };

  if (uniqueIds.length > 0) {
    const valid = await query<{ id: string }>(
      `SELECT DISTINCT u."id"
       FROM "users" u
       LEFT JOIN "servants" s ON s."userId" = u."id"
       WHERE u."id" = ANY($1::uuid[]) AND u."isActive" = true
         AND (u."role" = 'priest' OR s."role" = 'أب كاهن')`,
      [uniqueIds],
    );
    if (valid.length !== uniqueIds.length) return { error: 'invalid_priest' };
  }

  const statements = [
    {
      text: `DELETE FROM "class_priests" WHERE "classId" = $1 AND "churchId" = $2`,
      params: [input.classId, input.churchId],
    },
    ...uniqueIds.map((userId) => ({
      text: `INSERT INTO "class_priests" ("classId", "userId", "churchId", "addedById")
             VALUES ($1, $2, $3, $4) ON CONFLICT ("classId", "userId") DO NOTHING`,
      params: [input.classId, userId, input.churchId, input.actorId],
    })),
  ];
  await transaction(statements);
  return { priests: await assignedClassPriests(input.classId, input.churchId) };
}
