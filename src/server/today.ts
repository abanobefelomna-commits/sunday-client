import { query } from './db';
import { upcomingBirthdayKeys } from '../../app/lib/birthdays';

/** `scope` is the classes the account may read; null means every class. */
export async function loadToday(
  scope: string[] | null,
  today: string,
  include: { attendance: boolean; followUps: boolean },
) {
    const [absent, followUps, birthdays] = await Promise.all([
      include.attendance
        ? query(
            `SELECT c."id", c."name", k."name" AS "className", c."parentPhone", last."date"::text AS "date"
             FROM "children" c
             JOIN LATERAL (
               SELECT a."status"::text AS "status", a."date"
               FROM "attendance" a WHERE a."childId" = c."id"
               ORDER BY a."date" DESC LIMIT 1
             ) last ON true
             LEFT JOIN "classes" k ON k."id" = c."classId"
             WHERE c."deletedAt" IS NULL
               AND last."status" = 'absent'
               AND last."date" >= $2::date - 14
               AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))
             ORDER BY k."name", c."name" LIMIT 100`,
            [scope, today],
          )
        : [],
      include.followUps
        ? query(
            `SELECT f."id", c."id" AS "childId", c."name", c."parentPhone", f."reason",
                    f."priority", f."dueDate"::text AS "date"
             FROM "follow_ups" f
             JOIN "children" c ON c."id" = f."childId" AND c."deletedAt" IS NULL
             WHERE f."status" IN ('open', 'in_progress')
               AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))
             ORDER BY f."dueDate" ASC NULLS LAST, c."name" LIMIT 100`,
            [scope],
          )
        : [],
      query(
        `SELECT c."id", c."name", k."name" AS "className", c."parentPhone", c."birthDate"::text AS "date"
         FROM "children" c
         LEFT JOIN "classes" k ON k."id" = c."classId"
         WHERE c."deletedAt" IS NULL
           AND to_char(c."birthDate", 'MM-DD') = ANY($2::text[])
           AND ($1::uuid[] IS NULL OR c."classId" = ANY($1::uuid[]))
         ORDER BY array_position($2::text[], to_char(c."birthDate", 'MM-DD')), c."name" LIMIT 100`,
        [scope, upcomingBirthdayKeys(today)],
      ),
    ]);

  return { absent, followUps, birthdays };
}
