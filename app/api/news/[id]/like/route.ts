import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  getAccessContext,
  getAuthUser,
  jsonResponse,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { supportsNewsEngagement } from '@/src/server/news-engagement';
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

async function resolveNews(id: string): Promise<boolean> {
  const news = await queryOne<{ id: string }>(
    `SELECT "id" FROM "news" WHERE "id" = $1 LIMIT 1`,
    [id],
  );
  return Boolean(news);
}

async function likesCountFor(postId: string): Promise<number> {
  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS "count" FROM "news_likes" WHERE "postId" = $1`,
    [postId],
  );
  return Number(row?.count) || 0;
}

/**
 * Like a post. The composite primary key on (postId, userId) plus ON CONFLICT
 * DO NOTHING makes a double click, concurrent request or network retry
 * idempotent: the member ends with exactly one like row and the returned count
 * is always derived from the real rows.
 */
async function POSTHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return notFound('الخبر غير موجود');
    const access = await getAccessContext(auth);
    if (!(await checkNewsPostScope(access, id)).visible) return notFound('الخبر غير موجود');
    if (!(await supportsNewsEngagement())) return engagementMigrationRequired();
    if (!(await resolveNews(id))) return notFound('الخبر غير موجود');

    await query(
      `INSERT INTO "news_likes" ("postId", "userId", "createdAt")
       VALUES ($1, $2, now())
       ON CONFLICT ("postId", "userId") DO NOTHING`,
      [id, auth.sub],
      2,
    );
    const likesCount = await likesCountFor(id);
    return jsonResponse({ liked: true, likesCount });
  } catch (error: unknown) {
    console.error('Like news error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تسجيل الإعجاب');
  }
}

/** Remove the current member's like. Repeating the request is a no-op. */
async function DELETEHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return notFound('الخبر غير موجود');
    const access = await getAccessContext(auth);
    if (!(await checkNewsPostScope(access, id)).visible) return notFound('الخبر غير موجود');
    if (!(await supportsNewsEngagement())) return engagementMigrationRequired();
    if (!(await resolveNews(id))) return notFound('الخبر غير موجود');

    await query(
      `DELETE FROM "news_likes" WHERE "postId" = $1 AND "userId" = $2`,
      [id, auth.sub],
      2,
    );
    const likesCount = await likesCountFor(id);
    return jsonResponse({ liked: false, likesCount });
  } catch (error: unknown) {
    console.error('Unlike news error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل إلغاء الإعجاب');
  }
}

export const POST = withTenant(POSTHandler);
export const DELETE = withTenant(DELETEHandler);
