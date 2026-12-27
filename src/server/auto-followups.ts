import { query } from './db';
import { notifyFollowUpStakeholders } from './notifications';

/**
 * Open a follow-up when a child's two latest recorded sessions are both
 * absences. Called after attendance is saved.
 *
 * Nothing is opened while the child already has an open case, or again for the
 * same latest absence, so re-saving attendance cannot create duplicates. A
 * church that switched off the repeated-absence rule gets no automatic cases.
 */
export async function openFollowUpsForConsecutiveAbsences(
  childIds: string[],
  actorUserId: string,
): Promise<number> {
  if (childIds.length === 0) return 0;
  try {
    const created = await query<{
      id: string;
      childName: string;
      classId: string | null;
      servantId: string | null;
    }>(
      `WITH rule AS (
         SELECT "id" FROM "follow_up_rules"
         WHERE "ruleType" = 'repeated_absence' AND "isActive" = true
         ORDER BY "createdAt" ASC LIMIT 1
       ),
       recent AS (
         SELECT "childId", "status"::text AS "status", "date",
                row_number() OVER (PARTITION BY "childId" ORDER BY "date" DESC) AS rn
         FROM "attendance"
         WHERE "childId" = ANY($1::uuid[])
       ),
       absent AS (
         SELECT "childId", MAX("date") AS "latest"
         FROM recent
         WHERE rn <= 2
         GROUP BY "childId"
         HAVING COUNT(*) = 2 AND bool_and("status" = 'absent')
       ),
       opened AS (
         INSERT INTO "follow_ups"
           ("id", "childId", "classId", "servantId", "ruleId", "status", "priority", "source",
            "reason", "dedupeKey", "dueDate", "createdBy", "createdAt", "updatedAt")
         SELECT uuid_generate_v4(), c."id", c."classId", c."assignedServantId", rule."id",
                'open', 'high', 'rule', 'غياب مرتين متتاليتين',
                'consecutive-absence:' || c."id" || ':' || absent."latest",
                (absent."latest" + 3)::date, $2::uuid, now(), now()
         FROM absent
         JOIN "children" c ON c."id" = absent."childId" AND c."deletedAt" IS NULL
         CROSS JOIN rule
         WHERE NOT EXISTS (
           SELECT 1 FROM "follow_ups" f
           WHERE f."childId" = c."id"
             AND (f."status" IN ('open', 'in_progress')
                  OR f."dedupeKey" = 'consecutive-absence:' || c."id" || ':' || absent."latest")
         )
         ON CONFLICT DO NOTHING
         RETURNING "id", "childId", "classId", "servantId"
       ),
       logged AS (
         INSERT INTO "follow_up_activities"
           ("id", "followUpId", "childId", "type", "title", "notes", "createdBy", "occurredAt", "createdAt")
         SELECT uuid_generate_v4(), o."id", o."childId", 'status_change', 'تم فتح المتابعة تلقائيًا',
                'غياب مرتين متتاليتين', $2::uuid, now(), now()
         FROM opened o
       )
       SELECT o."id", c."name" AS "childName", o."classId", o."servantId"
       FROM opened o JOIN "children" c ON c."id" = o."childId"`,
      [childIds, actorUserId],
    );

    for (const item of created) {
      await notifyFollowUpStakeholders({
        type: 'follow_up_assigned',
        title: `متابعة جديدة: ${item.childName}`,
        body: 'غياب مرتين متتاليتين',
        followUpId: item.id,
        servantId: item.servantId,
        classId: item.classId,
        dedupeKey: `followup-assigned:${item.id}`,
      });
    }
    return created.length;
  } catch (error) {
    // Attendance is already saved; a follow-up problem must not fail that request.
    console.error('[auto-follow-up] failed:', error instanceof Error ? error.name : 'UnknownError');
    return 0;
  }
}
