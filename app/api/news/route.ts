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
import { escapeLikePattern } from '@/src/server/sql';
import {
  NewsMediaError,
  NEWS_MAX_IMAGE_BYTES,
  rejectVideoFileUpload,
  validateVideoUrl,
  validateNewsPostText,
  type ValidatedVideo,
} from '@/src/server/news-media';
import { requireTenantContext } from '@/src/server/tenant/context';
import { notifyNewsPublishedInApp } from '@/src/server/notifications';
import { isPushDeliveryConfigured, pushDeps } from '@/src/server/push/runtime';
import { sendNewsPublished } from '@/src/server/push/service';

/**
 * The video columns arrive with migration 018. Detect support once per process
 * so an environment that has not applied it yet keeps publishing text/image
 * posts instead of failing on an unknown column.
 */
let newsVideoColumns: boolean | null = null;
async function supportsNewsVideo(): Promise<boolean> {
  if (newsVideoColumns !== null) return newsVideoColumns;
  try {
    const row = await queryOne<{ present: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'news' AND column_name = 'videoUrl'
       ) AS present`,
    );
    newsVideoColumns = Boolean(row?.present);
  } catch {
    newsVideoColumns = false;
  }
  return newsVideoColumns;
}

async function GETHandler(req: Request) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized('لازم تسجّل الدخول أولاً');

    const { searchParams } = new URL(req.url);
    const rawSearch = searchParams.get('search') || null;
    const search = rawSearch ? escapeLikePattern(rawSearch) : null;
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
      videoUrl?: string | null;
      videoProvider?: string | null;
      videoId?: string | null;
      videoThumbnail?: string | null;
      authorUserName: string | null;
      authorUserRole: string | null;
      authorUserAvatar: string | null;
    }>(
      `SELECT
         n.*,
         u."name" AS "authorUserName",
         u."role" AS "authorUserRole",
         u."avatar" AS "authorUserAvatar"
       FROM "news" n
       LEFT JOIN "users" u ON u."id" = n."authorId"
       WHERE ($1::text IS NULL OR n."content" ILIKE '%' || $1 || '%' ESCAPE '\\' OR n."title" ILIKE '%' || $1 || '%' ESCAPE '\\')
       ORDER BY n."createdAt" DESC, n."id" DESC
       LIMIT $2 OFFSET $3`,
      [search, limit, offset],
    );

    const countRow = await queryOne<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM "news" n
       WHERE ($1::text IS NULL OR n."content" ILIKE '%' || $1 || '%' ESCAPE '\\' OR n."title" ILIKE '%' || $1 || '%' ESCAPE '\\')`,
      [search],
    );

    const total = countRow?.total || 0;

    const data = rows.map((r) => ({
      id: r.id,
      title: r.title,
      content: r.content,
      image: r.image,
      isPinned: r.isPinned,
      videoUrl: r.videoUrl ?? null,
      videoProvider: r.videoProvider ?? null,
      videoId: r.videoId ?? null,
      videoThumbnail: r.videoThumbnail ?? null,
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
    console.error('Get news error:', error instanceof Error ? error.name : 'UnknownError');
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

    let rawContent: unknown = '';
    let rawTitle: unknown = null;
    let isPinned = false;
    let imageUrl: string | null = null;
    let rawVideoUrl = '';

    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      rawContent = formData.get('content') ?? '';
      rawTitle = formData.get('title');
      const pinnedValue = formData.get('isPinned');
      if (pinnedValue !== null && pinnedValue !== 'true' && pinnedValue !== 'false') {
        return badRequest('قيمة تثبيت المنشور غير صالحة');
      }
      isPinned = pinnedValue === 'true';
      const videoValue = formData.get('videoUrl');
      if (videoValue !== null && typeof videoValue !== 'string') {
        return badRequest('رابط الفيديو غير صالح');
      }
      rawVideoUrl = typeof videoValue === 'string' ? videoValue : '';

      // Video files are deliberately rejected: the project has no object
      // storage, and video bytes must never be written to PostgreSQL/Neon.
      const videoFile = formData.get('video');
      if (videoFile !== null && !(videoFile instanceof File)) {
        return badRequest('ملف الفيديو غير صالح');
      }
      if (videoFile instanceof File && videoFile.size > 0) {
        rejectVideoFileUpload();
      }

      const fileValue = formData.get('image');
      if (fileValue !== null && !(fileValue instanceof File)) {
        return badRequest('ملف الصورة غير صالح');
      }
      if (fileValue instanceof File && fileValue.size > 0) {
        if (fileValue.size > NEWS_MAX_IMAGE_BYTES) {
          throw new UploadValidationError('حجم الصورة يجب ألا يتجاوز 3 ميجابايت');
        }
        const upload = await processUploadedImage(fileValue, 'news');
        imageUrl = upload.url;
      }
    } else {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return badRequest('بيانات المنشور غير صالحة');
      }
      rawContent = body.content ?? '';
      rawTitle = body.title ?? null;
      if (body.isPinned !== undefined && typeof body.isPinned !== 'boolean') {
        return badRequest('قيمة تثبيت المنشور غير صالحة');
      }
      isPinned = body.isPinned === true;
      if (body.image !== undefined && body.image !== null) {
        return badRequest('ارفع الصورة كملف للتحقق من نوعها ومحتواها');
      }
      if (body.videoUrl !== undefined && typeof body.videoUrl !== 'string') {
        return badRequest('رابط الفيديو غير صالح');
      }
      rawVideoUrl = typeof body.videoUrl === 'string' ? body.videoUrl : '';
    }

    if (typeof rawContent !== 'string' || (rawTitle !== null && typeof rawTitle !== 'string')) {
      return badRequest('عنوان المنشور أو نصه غير صالح');
    }
    const { content, title } = validateNewsPostText({ title: rawTitle, content: rawContent });

    let video: ValidatedVideo | null = null;
    if (rawVideoUrl.trim()) {
      video = validateVideoUrl(rawVideoUrl);
      if (!(await supportsNewsVideo())) {
        return jsonResponse(
          {
            code: 'NEWS_VIDEO_MIGRATION_REQUIRED',
            message:
              'ميزة فيديو الأخبار تحتاج تحديث قاعدة بيانات الكنيسة (Migration 018) قبل استخدامها.',
          },
          503,
        );
      }
    }

    if (!content && !title && !imageUrl && !video) {
      return badRequest('أضف عنوانًا أو نصًا أو صورة أو فيديو قبل النشر');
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

    const created = video
      ? await queryOne(
          `INSERT INTO "news" (
             "id", "title", "content", "image", "isPinned", "authorName", "authorRole",
             "authorId", "videoUrl", "videoProvider", "videoId", "videoThumbnail",
             "createdAt", "updatedAt"
           )
           VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), now())
           RETURNING *`,
          [
            title,
            content,
            imageUrl,
            isPinned,
            authorName,
            authorRole,
            authorId,
            video.url,
            video.provider,
            video.videoId,
            video.thumbnailUrl,
          ],
        )
      : await queryOne(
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
        const notificationType = isPinned
          ? 'church_announcement'
          : video
            ? 'video_post_published'
            : 'news_published';
        await notifyNewsPublishedInApp({
          postId: createdId,
          title,
          authorId,
          type: notificationType,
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
            timeZone: requireTenantContext().timezone,
            kind: isPinned ? 'announcement' : video ? 'video' : 'news',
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
    if (error instanceof NewsMediaError) {
      return jsonResponse(
        { code: error.code, message: error.message },
        error.status,
      );
    }
    console.error('Create news error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل نشر الخبر');
  }
}

export const GET = withTenant(GETHandler);
export const POST = withTenant(POSTHandler);
