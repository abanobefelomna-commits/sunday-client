import { query, queryOne } from './db';
import type { AccessContext } from './middleware';
import { canReadClass, canWriteClass, readScopeClassIds } from './middleware';
import {
  canReadClassProblem,
  canSendClassProblem,
  canUpdateClassProblem,
  isClassProblemAdmin,
  isPriestAccess,
} from './access';
import { recordAudit } from './audit';
import { optionalText, requiredText, oneOf } from './validation';
import { requireTenantContext } from './tenant/context';
import { priestUserIdsForClass } from './class-priests';
import { createNotification } from './notifications';
import { escapeLikePattern } from './sql';

export const PROBLEM_STATUSES = ['new', 'in_progress', 'resolved', 'closed'] as const;
export const PROBLEM_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const PROBLEM_CATEGORIES = [
  'class_issue',
  'missing_resource',
  'student_issue',
  'attendance_issue',
  'technical_issue',
  'support_request',
  'general_request',
  'other',
] as const;

export interface ClassProblemFilters {
  status?: string | null;
  classId?: string | null;
  priority?: string | null;
  search?: string | null;
}

interface ReportRow {
  id: string;
  classId: string | null;
  reporterId: string | null;
  category: string;
  title: string;
  description: string;
  priority: string;
  status: string;
  resolutionNote: string | null;
  resolvedAt: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  className?: string | null;
  reporterName?: string | null;
  assignedToMe?: boolean;
}

export interface ProblemReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: Date | string;
}

function mapReport(row: ReportRow) {
  return {
    id: row.id,
    classId: row.classId,
    category: row.category,
    title: row.title,
    description: row.description,
    priority: row.priority,
    status: row.status,
    resolutionNote: row.resolutionNote,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    assignedToMe: row.assignedToMe === true,
    class: row.classId ? { id: row.classId, name: row.className ?? null } : null,
    reporter: row.reporterId ? { id: row.reporterId, name: row.reporterName ?? null } : null,
  };
}

const WHERE_FILTERS = `
       p."churchId" = $8
   AND ($1::text IS NULL OR p."status" = $1)
   AND ($2::uuid IS NULL OR p."classId" = $2)
   AND ($3::text IS NULL OR p."priority" = $3)
   AND ($4::text IS NULL OR p."title" ILIKE '%' || $4 || '%' ESCAPE '\\' OR p."description" ILIKE '%' || $4 || '%' ESCAPE '\\')
   AND ($5::uuid[] IS NULL OR p."classId" = ANY($5::uuid[]))
   AND ($6::uuid IS NULL OR p."reporterId" = $6)
   AND ($7::uuid IS NULL OR EXISTS (
         SELECT 1 FROM "class_problem_assignees" a
         WHERE a."problemId" = p."id" AND a."userId" = $7
       ))`;

async function repliesFor(problemId: string): Promise<ProblemReply[]> {
  const rows = await query<{
    id: string;
    authorId: string;
    authorName: string;
    authorRole: string;
    body: string;
    createdAt: Date;
  }>(
    `SELECT r."id", r."authorId", u."name" AS "authorName", u."role"::text AS "authorRole",
            r."body", r."createdAt"
     FROM "class_problem_replies" r
     JOIN "users" u ON u."id" = r."authorId"
     WHERE r."problemId" = $1
     ORDER BY r."createdAt" ASC
     LIMIT 200`,
    [problemId],
  );
  return rows;
}

export async function listClassProblems(
  access: AccessContext,
  filters: ClassProblemFilters,
  page: number,
  limit: number,
) {
  const churchId = requireTenantContext().churchId;
  const scopeIds = readScopeClassIds(access);
  if (scopeIds !== null && scopeIds.length === 0) {
    return { data: [], meta: { total: 0, page, limit, totalPages: 0 } };
  }

  // A servant follows only the issues they sent. A priest follows only issues
  // snapshotted to them when the issue was created. Administrators keep the
  // church-wide overview for their readable classes.
  let reporterId: string | null = null;
  let assignedUserId: string | null = null;
  if (!isClassProblemAdmin(access)) {
    if (isPriestAccess(access)) assignedUserId = access.userId;
    else reporterId = access.userId;
  }

  const params = [
    filters.status ?? null,
    filters.classId ?? null,
    filters.priority ?? null,
    filters.search ? escapeLikePattern(filters.search) : null,
    scopeIds,
    reporterId,
    assignedUserId,
    churchId,
  ];
  const offset = (page - 1) * limit;

  const rows = await query<ReportRow>(
    `SELECT p."id", p."classId", p."reporterId", p."category", p."title", p."description",
            p."priority", p."status", p."resolutionNote", p."resolvedAt", p."createdAt", p."updatedAt",
            c."name" AS "className", u."name" AS "reporterName",
            EXISTS (
              SELECT 1 FROM "class_problem_assignees" a
              WHERE a."problemId" = p."id" AND a."userId" = $7
            ) AS "assignedToMe"
     FROM "class_problem_reports" p
     JOIN "classes" c ON c."id" = p."classId"
     JOIN "users" u ON u."id" = p."reporterId"
     WHERE ${WHERE_FILTERS}
     ORDER BY
       CASE p."status" WHEN 'new' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'resolved' THEN 2 ELSE 3 END,
       CASE p."priority" WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
       p."createdAt" DESC
     LIMIT $9 OFFSET $10`,
    [...params, limit, offset],
  );

  const countRow = await queryOne<{ total: number }>(
    `SELECT COUNT(*)::int AS total
     FROM "class_problem_reports" p
     WHERE ${WHERE_FILTERS}`,
    params,
  );

  const total = countRow?.total || 0;
  return {
    data: rows.map(mapReport),
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

export async function getClassProblem(access: AccessContext, id: string) {
  const churchId = requireTenantContext().churchId;
  const row = await queryOne<ReportRow>(
    `SELECT p."id", p."classId", p."reporterId", p."category", p."title", p."description",
            p."priority", p."status", p."resolutionNote", p."resolvedAt", p."createdAt", p."updatedAt",
            c."name" AS "className", u."name" AS "reporterName",
            EXISTS (
              SELECT 1 FROM "class_problem_assignees" a
              WHERE a."problemId" = p."id" AND a."userId" = $2
            ) AS "assignedToMe"
     FROM "class_problem_reports" p
     JOIN "classes" c ON c."id" = p."classId"
     JOIN "users" u ON u."id" = p."reporterId"
     WHERE p."id" = $1 AND p."churchId" = $3 LIMIT 1`,
    [id, access.userId, churchId],
  );
  if (!row) return null;
  if (!canReadClass(access, row.classId)) return 'forbidden' as const;
  if (
    !canReadClassProblem(access, {
      classId: row.classId ?? '',
      reporterId: row.reporterId ?? '',
      assignedToMe: row.assignedToMe === true,
    })
  ) {
    return 'forbidden' as const;
  }
  return { report: { ...mapReport(row), replies: await repliesFor(id) } };
}

export async function createClassProblem(
  access: AccessContext,
  input: {
    classId: string;
    category: string;
    title: string;
    description: string;
    priority?: string | null;
  },
) {
  // The priest receives issues; the priest never sends one from the inbox.
  if (isPriestAccess(access)) return { error: 'priest_cannot_report' as const };
  if (!canSendClassProblem(access, input.classId)) return { error: 'forbidden' as const };

  const category = oneOf(input.category, PROBLEM_CATEGORIES);
  if (!category) return { error: 'invalid_category' as const };
  const title = requiredText(input.title, 'عنوان المشكلة', 180);
  if (!title) return { error: 'title_required' as const };
  const description = requiredText(input.description, 'وصف المشكلة', 4000);
  if (!description) return { error: 'description_required' as const };
  const priority = oneOf(input.priority ?? 'medium', PROBLEM_PRIORITIES) ?? 'medium';
  const churchId = requireTenantContext().churchId;

  const cls = await queryOne<{ id: string; name: string }>(
    `SELECT "id", "name" FROM "classes"
     WHERE "id" = $1 AND "churchId" = $2 AND "isActive" = true AND "deletedAt" IS NULL LIMIT 1`,
    [input.classId, churchId],
  );
  if (!cls) return { error: 'class_not_found' as const };

  const priestUserIds = await priestUserIdsForClass(input.classId, churchId);
  if (priestUserIds.length === 0) return { error: 'no_priest' as const };

  const created = await queryOne<ReportRow>(
    `WITH created AS (
       INSERT INTO "class_problem_reports"
         ("id", "churchId", "classId", "reporterId", "category", "title", "description",
          "priority", "status", "createdAt", "updatedAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, 'new', now(), now())
       RETURNING "id", "classId", "reporterId", "category", "title", "description",
                 "priority", "status", "resolutionNote", "resolvedAt", "createdAt", "updatedAt"
     ),
     assigned AS (
       INSERT INTO "class_problem_assignees" ("problemId", "userId", "churchId")
       SELECT created."id", priest."userId", $1
       FROM created
       CROSS JOIN unnest($8::uuid[]) AS priest("userId")
       ON CONFLICT ("problemId", "userId") DO NOTHING
       RETURNING 1
     )
     SELECT created."id", created."classId", created."reporterId", created."category",
            created."title", created."description", created."priority", created."status",
            created."resolutionNote", created."resolvedAt", created."createdAt", created."updatedAt"
     FROM created`,
    [churchId, input.classId, access.userId, category, title, description, priority, priestUserIds],
  );
  if (!created) return { error: 'insert_failed' as const };

  await recordAudit({
    actorId: access.userId,
    action: 'class_problem.create',
    entityType: 'class_problem',
    entityId: created.id,
    after: { classId: input.classId, category, priority, priests: priestUserIds.length },
  });

  const link = `/classes/${input.classId}/problems?problem=${created.id}`;
  try {
    await Promise.all(
      priestUserIds.map((userId) =>
        createNotification({
          userId,
          type: 'class_problem_new',
          title: 'مشكلة جديدة في صندوق الفصل',
          body: 'وصلت مشكلة جديدة إلى صندوق فصلك وتحتاج إلى متابعة.',
          entityType: 'class_problem',
          entityId: created.id,
          link,
          dedupeKey: `class-problem:${created.id}:${userId}`,
        }),
      ),
    );
  } catch (error: unknown) {
    // The issue is already saved; a notification failure must never lose it.
    console.error('Class problem notification error:', error instanceof Error ? error.message : 'unknown');
  }

  try {
    const [runtime, push] = await Promise.all([
      import('./push/runtime'),
      import('./push/service'),
    ]);
    if (runtime.isPushDeliveryConfigured()) {
      await push.sendClassProblemPush(
        {
          churchId,
          problemId: created.id,
          classId: input.classId,
          priestUserIds,
          timeZone: requireTenantContext().timezone,
        },
        await runtime.pushDeps(),
      );
    }
  } catch (error: unknown) {
    // Device push is best-effort and must not roll back or delay the issue.
    console.error('Class problem push error:', error instanceof Error ? error.message : 'unknown');
  }

  await query(
    `UPDATE "class_problem_assignees" SET "notifiedAt" = now()
     WHERE "problemId" = $1 AND "userId" = ANY($2::uuid[])`,
    [created.id, priestUserIds],
  ).catch(() => undefined);

  return { report: mapReport({ ...created, className: cls.name }) };
}

export async function updateClassProblem(
  access: AccessContext,
  id: string,
  input: {
    status?: string | null;
    priority?: string | null;
    resolutionNote?: string | null;
    reply?: string | null;
  },
) {
  const churchId = requireTenantContext().churchId;
  const existing = await queryOne<{
    id: string;
    classId: string;
    reporterId: string;
    status: string;
    priority: string;
    title: string;
    assignedToMe: boolean;
  }>(
    `SELECT p."id", p."classId", p."reporterId", p."status", p."priority", p."title",
            EXISTS (
              SELECT 1 FROM "class_problem_assignees" a
              WHERE a."problemId" = p."id" AND a."userId" = $2
            ) AS "assignedToMe"
     FROM "class_problem_reports" p
     WHERE p."id" = $1 AND p."churchId" = $3 LIMIT 1`,
    [id, access.userId, churchId],
  );
  if (!existing) return { error: 'not_found' as const };

  const allowed = canUpdateClassProblem(access, {
    classId: existing.classId,
    reporterId: existing.reporterId,
    assignedToMe: existing.assignedToMe === true,
  });
  if (!allowed) return { error: 'forbidden' as const };
  // Keep the existing class-write guard for administrators; every priest path
  // is already limited to an explicit assignee row above.
  if (isClassProblemAdmin(access) && !canWriteClass(access, existing.classId)) {
    return { error: 'forbidden' as const };
  }

  const status = input.status === undefined ? null : oneOf(input.status, PROBLEM_STATUSES);
  if (input.status !== undefined && !status) return { error: 'invalid_status' as const };
  const priority = input.priority === undefined ? null : oneOf(input.priority, PROBLEM_PRIORITIES);
  if (input.priority !== undefined && !priority) return { error: 'invalid_priority' as const };
  const note =
    input.resolutionNote === undefined
      ? null
      : input.resolutionNote === null || input.resolutionNote === ''
        ? null
        : optionalText(input.resolutionNote, 2000);
  if (input.resolutionNote !== undefined && input.resolutionNote !== null && input.resolutionNote !== '' && !note) {
    return { error: 'invalid_note' as const };
  }
  const reply = input.reply === undefined ? null : requiredText(input.reply, 'الرد', 2000);
  if (input.reply !== undefined && !reply) return { error: 'invalid_reply' as const };
  if (status === null && priority === null && input.resolutionNote === undefined && reply === null) {
    return { error: 'nothing_to_update' as const };
  }

  if (reply) {
    await query(
      `INSERT INTO "class_problem_replies" ("id", "problemId", "authorId", "body", "createdAt")
       VALUES (uuid_generate_v4(), $1, $2, $3, now())`,
      [id, access.userId, reply],
    );
  }

  const updated = await queryOne<ReportRow>(
    `UPDATE "class_problem_reports"
     SET "status" = COALESCE($1, "status"),
         "priority" = COALESCE($2, "priority"),
         "resolutionNote" = CASE WHEN $3::boolean THEN $4 ELSE "resolutionNote" END,
         "resolvedAt" = CASE
           WHEN $1 IN ('resolved', 'closed') THEN now()
           WHEN $1 IN ('new', 'in_progress') THEN NULL
           ELSE "resolvedAt" END,
         "updatedAt" = now()
     WHERE "id" = $5 AND "churchId" = $6
     RETURNING *`,
    [
      status,
      priority,
      input.resolutionNote !== undefined,
      input.resolutionNote === null || input.resolutionNote === '' ? null : note,
      id,
      churchId,
    ],
  );
  if (!updated) return { error: 'update_failed' as const };

  await recordAudit({
    actorId: access.userId,
    action: updated.status === 'resolved' || updated.status === 'closed' ? 'class_problem.resolve' : 'class_problem.update',
    entityType: 'class_problem',
    entityId: id,
    before: { status: existing.status, priority: existing.priority },
    after: { status: updated.status, priority: updated.priority, replied: reply !== null },
  });

  const classRow = await queryOne<{ name: string }>(
    `SELECT "name" FROM "classes" WHERE "id" = $1 LIMIT 1`,
    [existing.classId],
  );
  return {
    report: {
      ...mapReport({ ...updated, className: classRow?.name ?? null }),
      replies: await repliesFor(id),
    },
  };
}
