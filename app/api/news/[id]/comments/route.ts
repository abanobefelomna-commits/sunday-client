import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  badRequest,
  getAccessContext,
  getAuthUser,
  jsonResponse,
  notFound,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { mediaDescriptorFromMeta } from '@/src/server/upload';
import {
  canModerateNewsEngagement,
  supportsNewsEngagement,
  validateCommentContent,
} from '@/src/server/news-engagement';
import { checkNewsPostScope } from '@/src/server/news-service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_COMMENT_PAGE_SIZE = 20;
const MAX_COMMENT_PAGE_SIZE = 50;

function engagementMigrationRequired() {
  return jsonResponse(
    {
      code: 'NEWS_ENGAGEMENT_MIGRATION_REQUIRED',
      message: 'ميزة الإعجابات والتعليقات تحتاج تحديث قاعدة بيانات الكنيسة (Migration 027).',
    },
    503,
  );
}

interface CommentRow {
  id: string;
  newsId: string;
  userId: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  authorName: string | null;
  authorRole: string | null;
  authorHasAvatar: boolean;
  authorAvatarUrl: string | null;
  authorAvatarVersion: string | null;
  totalCount?: number;
}

function serializeComment(row: CommentRow, canDelete: boolean) {
  const avatarMeta = mediaDescriptorFromMeta(
    {
      hasMedia: row.authorHasAvatar,
      externalUrl: row.authorAvatarUrl,
      version: row.authorAvatarVersion,
    },
    `/api/users/${row.userId}/avatar`,
  );
  return {
    id: row.id,
    newsId: row.newsId,
    content: row.content,
    authorId: row.userId,
    authorName: row.authorName,
    authorRole: row.authorRole,
    author: {
      id: row.userId,
      name: row.authorName || '',
      role: row.authorRole || '',
      avatar: avatarMeta.url,
      hasAvatar: avatarMeta.hasMedia,
    },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    canDelete,
  };
}

async function commentsCountFor(postId: string): Promise<number> {
  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS "count" FROM "news_comments"
     WHERE "postId" = $1 AND "deletedAt" IS NULL`,
    [postId],
  );
  return Number(row?.count) || 0;
}

async function GETHandler(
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

    const news = await queryOne<{ authorId: string | null }>(
      `SELECT "authorId" FROM "news" WHERE "id" = $1 LIMIT 1`,
      [id],
    );
    if (!news) return notFound('الخبر غير موجود');

    const { searchParams } = new URL(req.url);
    const parsedPage = parseInt(searchParams.get('page') || '1', 10);
    const parsedLimit = parseInt(searchParams.get('limit') || String(DEFAULT_COMMENT_PAGE_SIZE), 10);
    const page = Number.isFinite(parsedPage) ? Math.max(1, parsedPage) : 1;
    const limit = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(MAX_COMMENT_PAGE_SIZE, parsedLimit))
      : DEFAULT_COMMENT_PAGE_SIZE;
    const offset = (page - 1) * limit;

    const canModerate = canModerateNewsEngagement(access, auth.sub, news.authorId);

    const rows = await query<CommentRow>(
      `SELECT
         c."id", c."postId" AS "newsId", c."authorId" AS "userId",
         c."body" AS "content", c."createdAt", c."updatedAt",
         u."name" AS "authorName",
         u."role" AS "authorRole",
         (u."avatar" IS NOT NULL AND u."avatar" <> '') AS "authorHasAvatar",
         CASE WHEN u."avatar" IS NOT NULL AND u."avatar" <> '' AND u."avatar" NOT LIKE 'data:%' AND u."avatar" NOT LIKE 'r2:%'
           THEN u."avatar" ELSE NULL END AS "authorAvatarUrl",
         FLOOR(EXTRACT(EPOCH FROM u."updatedAt"))::bigint::text AS "authorAvatarVersion",
         COUNT(*) OVER()::int AS "totalCount"
       FROM "news_comments" c
       LEFT JOIN "users" u ON u."id" = c."authorId"
       WHERE c."postId" = $1 AND c."deletedAt" IS NULL
       ORDER BY c."createdAt" ASC, c."id" ASC
       LIMIT $2 OFFSET $3`,
      [id, limit, offset],
    );

    const total = rows[0]?.totalCount ?? 0;
    const data = rows.map((row) =>
      serializeComment(row, row.userId === auth.sub || canModerate),
    );

    return jsonResponse({
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error: unknown) {
    console.error('Get news comments error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب التعليقات');
  }
}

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

    const news = await queryOne<{ id: string }>(
      `SELECT "id" FROM "news" WHERE "id" = $1 LIMIT 1`,
      [id],
    );
    if (!news) return notFound('الخبر غير موجود');

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return badRequest('بيانات التعليق غير صالحة');
    }
    const validation = validateCommentContent((body as { content?: unknown }).content);
    if (!validation.ok) return badRequest(validation.message, validation.code);

    const row = await queryOne<CommentRow>(
      `WITH inserted AS (
         INSERT INTO "news_comments" ("id", "postId", "authorId", "body", "createdAt", "updatedAt")
         VALUES (uuid_generate_v4(), $1, $2, $3, now(), now())
         RETURNING "id", "postId" AS "newsId", "authorId" AS "userId",
                   "body" AS "content", "createdAt", "updatedAt"
       )
       SELECT
         i."id", i."newsId", i."userId", i."content", i."createdAt", i."updatedAt",
         u."name" AS "authorName",
         u."role" AS "authorRole",
         (u."avatar" IS NOT NULL AND u."avatar" <> '') AS "authorHasAvatar",
         CASE WHEN u."avatar" IS NOT NULL AND u."avatar" <> '' AND u."avatar" NOT LIKE 'data:%' AND u."avatar" NOT LIKE 'r2:%'
           THEN u."avatar" ELSE NULL END AS "authorAvatarUrl",
         FLOOR(EXTRACT(EPOCH FROM u."updatedAt"))::bigint::text AS "authorAvatarVersion"
       FROM inserted i
       LEFT JOIN "users" u ON u."id" = i."userId"
       LIMIT 1`,
      [id, auth.sub, validation.content],
    );
    if (!row) return serverError('فشل إضافة التعليق');

    const commentsCount = await commentsCountFor(id);
    return jsonResponse(
      { comment: serializeComment(row, true), commentsCount },
      201,
    );
  } catch (error: unknown) {
    console.error('Create news comment error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل إضافة التعليق');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
