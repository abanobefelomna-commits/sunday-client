import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  forbidden,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import {
  canModerateNewsEngagement,
  supportsNewsEngagement,
} from '@/src/server/news-engagement';
import { checkNewsPostScope } from '@/src/server/news-service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function engagementMigrationRequired() {
  return jsonResponse(
    {
      code: 'NEWS_ENGAGEMENT_MIGRATION_REQUIRED',
      message: 'ميزة الإعجابات والتعليقات تحتاج تحديث قاعدة بيانات الكنيسة (Migration 027).',
    },
    503,
  );
}

async function DELETEHandler(
  req: Request,
  { params }: { params: Promise<{ id: string; commentId: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const { id, commentId } = await params;
    if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(commentId)) {
      return notFound('التعليق غير موجود');
    }
    const access = await getAccessContext(auth);
    if (!(await checkNewsPostScope(access, id)).visible) return notFound('التعليق غير موجود');
    if (!(await supportsNewsEngagement())) return engagementMigrationRequired();

    const existing = await queryOne<{
      id: string;
      userId: string;
      postAuthorId: string | null;
    }>(
      `SELECT c."id", c."authorId" AS "userId", n."authorId" AS "postAuthorId"
       FROM "news_comments" c
       JOIN "news" n ON n."id" = c."postId"
       WHERE c."id" = $1 AND c."postId" = $2 AND c."deletedAt" IS NULL
       LIMIT 1`,
      [commentId, id],
    );
    if (!existing) return notFound('التعليق غير موجود');

    const allowed =
      existing.userId === auth.sub ||
      canModerateNewsEngagement(access, auth.sub, existing.postAuthorId);
    if (!allowed) return forbidden('غير مسموح بحذف هذا التعليق');

    await query(
      `UPDATE "news_comments"
       SET "deletedAt" = now(), "updatedAt" = now()
       WHERE "id" = $1 AND "postId" = $2 AND "deletedAt" IS NULL`,
      [commentId, id],
      2,
    );
    const countRow = await queryOne<{ count: number }>(
      `SELECT COUNT(*)::int AS "count" FROM "news_comments"
       WHERE "postId" = $1 AND "deletedAt" IS NULL`,
      [id],
    );
    return jsonResponse({
      deletedId: commentId,
      commentsCount: Number(countRow?.count) || 0,
    });
  } catch (error: unknown) {
    console.error('Delete news comment error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف التعليق');
  }
}

export const DELETE = withTenant(DELETEHandler);
