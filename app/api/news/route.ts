import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import {
  getAuthUser,
  getAccessContext,
  jsonResponse,
  badRequest,
  forbidden,
  serverError,
  unauthorized,
} from '@/src/server/middleware';
import { processUploadedImage, UploadValidationError } from '@/src/server/upload';
import { requireTenantContext } from '@/src/server/tenant/context';
import { notifyNewsPublishedInApp } from '@/src/server/notifications';
import { isPushDeliveryConfigured, pushDeps } from '@/src/server/push/runtime';
import { sendNewsPublished } from '@/src/server/push/service';

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search') || null;
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.max(1, Math.min(100, parseInt(searchParams.get('limit') || '20', 10)));
    const offset = (page - 1) * limit;

    const rows = await query<{
      id: string;
      title: string | null;
      content: string;
      image: string | null;
      isPinned: boolean;
      authorName: string | null;
      authorRole: string | null;
      authorId: string | null;
      createdAt: Date;
      updatedAt: Date;
      authorUserName: string | null;
      authorUserRole: string | null;
      authorUserAvatar: string | null;
    }>(
      `SELECT
         n."id",
         n."title",
         n."content",
         n."image",
         n."isPinned",
         n."authorName",
         n."authorRole",
         n."authorId",
         n."createdAt",
         n."updatedAt",
         u."name" AS "authorUserName",
         u."role" AS "authorUserRole",
         u."avatar" AS "authorUserAvatar"
       FROM "news" n
       LEFT JOIN "users" u ON u."id" = n."authorId"
       WHERE ($1::text IS NULL OR n."content" ILIKE '%' || $1 || '%' OR n."title" ILIKE '%' || $1 || '%')
       ORDER BY n."isPinned" DESC, n."createdAt" DESC
       LIMIT $2 OFFSET $3`,
      [search, limit, offset],
    );

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM "news" n
       WHERE ($1::text IS NULL OR n."content" ILIKE '%' || $1 || '%' OR n."title" ILIKE '%' || $1 || '%')`,
      [search],
    );

    const total = countRow?.total || 0;

    const data = rows.map((r) => ({
      id: r.id,
      title: r.title,
      content: r.content,
      image: r.image,
      isPinned: r.isPinned,
      authorName: r.authorName,
      authorRole: r.authorRole,
      authorId: r.authorId,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      author: r.authorId
        ? {
            id: r.authorId,
            name: r.authorUserName || r.authorName,
            role: r.authorUserRole || r.authorRole,
            avatar: r.authorUserAvatar,
          }
        : null,
    }));

    return jsonResponse({
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error: unknown) {
    console.error('Get news error:', error);
    return serverError('فشل جلب الأخبار');
  }
}

async function POSTHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const access = await getAccessContext(auth);
    const canWriteNews =
      access.privileged || access.permissions?.includes('news.write');
    if (!canWriteNews) {
      return forbidden('ليس لديك صلاحية لنشر الأخبار');
    }

    let content = '';
    let title: string | null = null;
    let isPinned = false;
    let imageUrl: string | null = null;

    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      content = (formData.get('content') as string) || '';
      title = (formData.get('title') as string) || null;
      isPinned = formData.get('isPinned') === 'true';

      const file = formData.get('image') as File | null;
      if (file && file instanceof File && file.size > 0) {
        const upload = await processUploadedImage(file, 'news');
        imageUrl = upload.url;
      }
    } else {
      const body = await req.json();
      content = body.content || '';
      title = body.title || null;
      isPinned = Boolean(body.isPinned);
      imageUrl = body.image || null;
    }

    if (!content.trim()) {
      return badRequest('نص الخبر مطلوب');
    }

    let authorName: string | null = null;
    let authorRole: string | null = null;
    const authorId: string | null = auth?.sub || null;

    if (authorId) {
      const user = await queryOne<{ name: string; role: string }>(
        `SELECT "name", "role" FROM "users" WHERE "id" = $1 LIMIT 1`,
        [authorId],
      );
      if (user) {
        authorName = user.name;
        authorRole = user.role;
      }
    }

    const created = await queryOne(
      `INSERT INTO "news" (
         "id", "title", "content", "image", "isPinned", "authorName", "authorRole", "authorId", "createdAt", "updatedAt"
       )
       VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, now(), now())
       RETURNING *`,
      [title, content, imageUrl, isPinned, authorName, authorRole, authorId],
    );

    // A published announcement reaches the church's own members only. The
    // payload is a fixed generic text + internal link, so no announcement body,
    // child name or personal data leaves the app.
    const createdId = (created as { id?: string } | null)?.id;
    if (createdId) {
      try {
        await notifyNewsPublishedInApp({
          postId: createdId,
          title,
          authorId,
        });
      } catch (inAppError) {
        console.warn(
          '[news] in-app notification skipped:',
          inAppError instanceof Error ? inAppError.message : 'error',
        );
      }
    }
    if (createdId && isPushDeliveryConfigured()) {
      try {
        await sendNewsPublished(
          {
            churchId: requireTenantContext().churchId,
            postId: createdId,
            excludeUserId: authorId,
          },
          await pushDeps(),
        );
      } catch (pushError) {
        // Publishing must succeed even when push delivery is unavailable.
        console.warn(
          '[news] push delivery skipped:',
          pushError instanceof Error ? pushError.message : 'error',
        );
      }
    }

    return jsonResponse(created, 201);
  } catch (error: unknown) {
    if (error instanceof UploadValidationError) {
      return badRequest(error.message);
    }
    console.error('Create news error:', error);
    return serverError('فشل نشر الخبر');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
