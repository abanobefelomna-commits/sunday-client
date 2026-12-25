import { query, queryOne } from './db';
import { requireTenantContext } from './tenant/context';
import { DEFAULT_CLASSES, LEGACY_DEFAULT_CLASS_NAMES, SERVICE_DEFAULT_CLASSES } from './class-defaults';
import { hasServicesSchema } from './services';

export { DEFAULT_CLASSES } from './class-defaults';

export const DEFAULT_CLASSES_ENSURED_TTL_MS = 6 * 60 * 60_000;
const ensuredDefaultClasses = new Map<string, number>();
const ensuringDefaultClasses = new Map<string, Promise<void>>();

/**
 * Every church has all three services (migration 026), so the default classes
 * of preparatory and secondary are prepared automatically alongside the Sunday
 * school ones. Idempotent (keyed by church, service and grade) and best effort:
 * a failure here must never break the request that triggered the check.
 */
async function ensureOtherServiceClasses(): Promise<void> {
  for (const key of ['preparatory', 'secondary'] as const) {
    try {
      await ensureServiceDefaultClasses(key);
    } catch (error) {
      console.error(
        '[classes] service default classes skipped:',
        key,
        error instanceof Error ? error.name : 'UnknownError',
      );
    }
  }
}

export function invalidateDefaultClassesCache(churchId?: string): void {
  if (!churchId) {
    ensuredDefaultClasses.clear();
    return;
  }
  ensuredDefaultClasses.delete(churchId);
}

/**
 * Ensure default classes exist for the active church.
 *
 * Cached in process memory per `churchId` for 6 hours and preceded by a
 * lightweight read-only check so normal GET requests never execute redundant
 * UPDATE/INSERT CTE writes against PostgreSQL.
 */
export async function ensureDefaultClasses(options: { force?: boolean } = {}): Promise<void> {
  const { churchId } = requireTenantContext();
  const now = Date.now();
  if (!options.force) {
    const cachedUntil = ensuredDefaultClasses.get(churchId);
    if (cachedUntil && cachedUntil > now) return;
  }

  const inflight = ensuringDefaultClasses.get(churchId);
  if (inflight && !options.force) return inflight;

  const task = (async () => {
    await renameLegacyDefaultClassNames(churchId);
    const grades = DEFAULT_CLASSES.map((item) => item.grade);

    if (!options.force) {
      // Fast read-only check: skip all writes when every default grade already
      // exists and no row is missing its churchId.
      const check = await queryOne<{
        gradeCount: number;
        hasNullChurch: boolean;
      }>(
        `SELECT
           (SELECT COUNT(DISTINCT "grade"::text)::int FROM "classes"
            WHERE "churchId" = $1 AND "grade"::text = ANY($2::text[])) AS "gradeCount",
           EXISTS (SELECT 1 FROM "classes" WHERE "churchId" IS NULL) AS "hasNullChurch"`,
        [churchId, grades],
      );
      if (check && !check.hasNullChurch && check.gradeCount >= grades.length) {
        await ensureOtherServiceClasses();
        ensuredDefaultClasses.set(churchId, Date.now() + DEFAULT_CLASSES_ENSURED_TTL_MS);
        return;
      }
    }

    const names = DEFAULT_CLASSES.map((item) => item.name);
    const sortOrders = DEFAULT_CLASSES.map((item) => item.sortOrder);

    await query(
      `UPDATE "classes" SET "churchId" = $1
       WHERE "churchId" IS NULL`,
      [churchId],
    );
    // A church created before the nursery grade existed has the seven old default
    // classes at sortOrder 1..7. Shift them once, in the same statement that adds
    // nursery, so nursery opens the list even before migration 021 is applied.
    // The shift is skipped as soon as any nursery row exists, so it never repeats.
    await query(
      `WITH defaults AS (
         SELECT * FROM unnest($2::text[], $3::text[], $4::integer[])
           AS d(name, grade, sortOrder)
       ),
       missing_nursery AS (
         SELECT NOT EXISTS (
           SELECT 1 FROM "classes" existing
           WHERE existing."churchId" = $1 AND existing."grade"::text = 'nursery'
         ) AS missing
       ),
       shifted AS (
         UPDATE "classes" c
         SET "sortOrder" = c."sortOrder" + 1
         FROM missing_nursery m
         WHERE m.missing
           AND c."churchId" = $1
           AND c."deletedAt" IS NULL
           AND c."grade"::text = ANY($5::text[])
         RETURNING c."id"
       )
       INSERT INTO "classes"
         ("id", "churchId", "name", "nameKey", "grade", "academicYear", "isActive", "sortOrder", "createdAt", "updatedAt")
       SELECT uuid_generate_v4(), $1, defaults.name, lower(trim(defaults.name)),
              defaults.grade, 'عام', true, defaults.sortOrder, now(), now()
       FROM defaults
       WHERE NOT EXISTS (
         SELECT 1 FROM "classes" existing
         WHERE existing."churchId" = $1 AND existing."grade"::text = defaults.grade
       )
       ON CONFLICT DO NOTHING`,
      [churchId, names, grades, sortOrders, grades],
    );

    // Migration 023 attaches every existing class to Sunday school. New default
    // rows inserted above (and any class created without a service) are attached
    // here too, but only when the services schema exists. Legacy tenants keep the
    // exact previous shape.
    if (await hasServicesSchema()) {
      const sunday = await queryOne<{ id: string }>(
        `SELECT "id" FROM "services" WHERE "key" = 'sunday_school' LIMIT 1`,
      );
      if (sunday) {
        await query(
          `UPDATE "classes" SET "serviceId" = $1
           WHERE "churchId" = $2 AND "serviceId" IS NULL`,
          [sunday.id, churchId],
        );
      }
    }

    await ensureOtherServiceClasses();
    ensuredDefaultClasses.set(churchId, Date.now() + DEFAULT_CLASSES_ENSURED_TTL_MS);
  })();

  ensuringDefaultClasses.set(churchId, task);
  try {
    await task;
  } finally {
    if (ensuringDefaultClasses.get(churchId) === task) {
      ensuringDefaultClasses.delete(churchId);
    }
  }
}

/**
 * Seed the default classes of one service. Called for every church's
 * non-Sunday-school services by `ensureDefaultClasses` and by tenant
 * provisioning. The insertion is keyed by
 * (churchId, serviceId, grade) so re-running it never duplicates a class,
 * overwrites a renamed one or brings back one the church deleted.
 */
export async function ensureServiceDefaultClasses(serviceKey: string): Promise<number> {
  const seeds = SERVICE_DEFAULT_CLASSES[serviceKey];
  if (!seeds?.length) return 0;
  if (!(await hasServicesSchema())) return 0;

  const { churchId } = requireTenantContext();
  const service = await queryOne<{ id: string }>(
    `SELECT "id" FROM "services" WHERE "key" = $1 LIMIT 1`,
    [serviceKey],
  );
  if (!service) return 0;

  const inserted = await query<{ id: string }>(
    `INSERT INTO "classes"
       ("id", "churchId", "name", "nameKey", "grade", "academicYear",
        "isActive", "sortOrder", "serviceId", "createdAt", "updatedAt")
     SELECT uuid_generate_v4(), $1, defaults.name, lower(trim(defaults.name)),
            defaults.grade, 'غير محدد', true, defaults.sortOrder, $2, now(), now()
     FROM unnest($3::text[], $4::text[], $5::integer[])
       AS defaults(name, grade, sortOrder)
     WHERE NOT EXISTS (
       SELECT 1 FROM "classes" existing
       WHERE existing."churchId" = $1
         AND existing."serviceId" = $2
         AND existing."grade"::text = defaults.grade
     )
     ON CONFLICT DO NOTHING
     RETURNING "id"`,
    [
      churchId,
      service.id,
      seeds.map((item) => item.name),
      seeds.map((item) => item.grade),
      seeds.map((item) => item.sortOrder),
    ],
  );

  return inserted.length;
}

/**
 * Switch the original English default names ("Nursery", "Class 1" ...) to the
 * Arabic defaults. Only a class that still has the exact English default name
 * for its grade is touched, so names an administrator chose are never changed,
 * and a rename is skipped when the Arabic name is already taken in the church.
 * A failure here must never block seeding, so it is logged and swallowed.
 */
async function renameLegacyDefaultClassNames(churchId: string): Promise<void> {
  try {
    const grades = LEGACY_DEFAULT_CLASS_NAMES.map((item) => item.grade as string);
    const oldNames = LEGACY_DEFAULT_CLASS_NAMES.map((item) => item.name as string);
    const newNames = LEGACY_DEFAULT_CLASS_NAMES.map((item) => {
      const seed = DEFAULT_CLASSES.find((entry) => entry.grade === item.grade);
      return (seed ? seed.name : item.name) as string;
    });
    await query(
      `UPDATE "classes" AS c
       SET "name" = legacy."newName",
           "nameKey" = lower(trim(legacy."newName")),
           "updatedAt" = now()
       FROM unnest($2::text[], $3::text[], $4::text[])
         AS legacy("grade", "oldName", "newName")
       WHERE c."churchId" = $1
         AND c."deletedAt" IS NULL
         AND c."grade"::text = legacy."grade"
         AND c."name" = legacy."oldName"
         AND NOT EXISTS (
           SELECT 1 FROM "classes" other
           WHERE other."churchId" = $1
             AND other."deletedAt" IS NULL
             AND other."id" <> c."id"
             AND lower(trim(other."name")) = lower(trim(legacy."newName"))
         )`,
      [churchId, grades, oldNames, newNames],
    );
  } catch (error) {
    console.error(
      '[classes] legacy default name update skipped:',
      error instanceof Error ? error.name : 'UnknownError',
    );
  }
}

export async function restoreDefaultClasses(): Promise<void> {
  const { churchId } = requireTenantContext();
  const grades = DEFAULT_CLASSES.map((item) => item.grade);
  const names = DEFAULT_CLASSES.map((item) => item.name);
  const duplicateGrades = await queryOne<{ grade: string }>(
    `SELECT "grade"::text AS "grade"
     FROM "classes"
     WHERE "churchId" = $1 AND "deletedAt" IS NULL AND "grade"::text = ANY($2::text[])
     GROUP BY "grade" HAVING COUNT(*) > 1
     LIMIT 1`,
    [churchId, grades],
  );
  if (duplicateGrades) {
    throw Object.assign(new Error('Resolve duplicate default class records before restoring defaults'), {
      code: 'CLASS_DEFAULTS_CONFLICT',
    });
  }
  const nameConflict = await queryOne<{ id: string }>(
    `SELECT "id" FROM "classes"
     WHERE "churchId" = $1 AND "deletedAt" IS NULL
       AND lower(trim("name")) = ANY($2::text[])
       AND NOT ("grade"::text = ANY($3::text[]))
     LIMIT 1`,
    [churchId, names.map((name) => name.toLowerCase()), grades],
  );
  if (nameConflict) {
    throw Object.assign(new Error('A custom class is using one of the default names'), {
      code: 'CLASS_DEFAULTS_CONFLICT',
    });
  }
  invalidateDefaultClassesCache(churchId);
  await ensureDefaultClasses({ force: true });
  await query(
    `UPDATE "classes" AS c
     SET "name" = defaults.name,
         "nameKey" = lower(trim(defaults.name)),
         "description" = NULL,
         "isActive" = true,
         "sortOrder" = defaults.sortOrder,
         "updatedAt" = now()
     FROM unnest($2::text[], $3::text[], $4::integer[]) AS defaults(name, grade, sortOrder)
     WHERE c."churchId" = $1 AND c."grade"::text = defaults.grade`,
    [
      churchId,
      DEFAULT_CLASSES.map((item) => item.name),
      grades,
      DEFAULT_CLASSES.map((item) => item.sortOrder),
    ],
  );
}
