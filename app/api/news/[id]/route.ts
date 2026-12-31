import { withTenant } from '@/src/server/tenant/route';
import { query, queryOne } from '@/src/server/db';
import { getAuthUser, getAccessContext, jsonResponse, notFound, forbidden, unauthorized, serverError, badRequest } from '@/src/server/middleware';
import { mediaDescriptorFromMeta, toMediaDescriptor, UploadValidationError } from '@/src/server/upload';
import { requireTenantContext } from '@/src/server/tenant/context';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import {
  deleteReplacedMediaRef,
  isMediaStorageError,
  storeImageForTenant,
  type StoredImageResult,
} from '@/src/server/media';
import {
  NewsMediaError,
  NEWS_MAX_IMAGE_BYTES,
  validateNewsPostText,
  validateVideoUrl,
} from '@/src/server/news-media';
import { supportsNewsEngagement } from '@/src/server/news-engagement';
import { supportsNewsVideo } from '@/src/server/news-schema';
import { isServiceAdmin } from '@/src/server/access';
import {
  canManageNewsPostService,
  checkNewsPostScope,
} from '@/src/server/news-service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    const scope = await checkNewsPostScope(access, id);
    if (!scope.visible) return notFound('الخبر غير موجود');

    const hasVideo = await supportsNewsVideo();
    const hasEngagement = await supportsNewsEngagement();
    const row = await queryOne<{
      id: string;
      title: string | null;
      content: string;
      hasImage: boolean;
      imageUrl: string | null;
      imageVersion: string | null;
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
      authorHasAvatar: boolean;
      authorAvatarUrl: string | null;
      authorAvatarVersion: string | null;
      likesCount: number;
      commentsCount: number;
      likedByMe: boolean;
    }>(
      `SELECT
         n."id", n."title", n."content",
         (n."image" IS NOT NULL AND n."image" <> '') AS "hasImage",
         CASE WHEN n."image" IS NOT NULL AND n."image" <> '' AND n."image" NOT LIKE 'data:%' AND n."image" NOT LIKE 'r2:%'
           THEN n."image" ELSE NULL END AS "imageUrl",
         FLOOR(EXTRACT(EPOCH FROM n."updatedAt"))::bigint::text AS "imageVersion",
         n."isPinned", n."authorName", n."authorRole", n."authorId",
         n."createdAt", n."updatedAt",
         ${hasVideo ? 'n."videoUrl", n."videoProvider", n."videoId", n."videoThumbnail",' : ''}
         u."name" AS "authorUserName",
         u."role" AS "authorUserRole",
         (u."avatar" IS NOT NULL AND u."avatar" <> '') AS "authorHasAvatar",
         CASE WHEN u."avatar" IS NOT NULL AND u."avatar" <> '' AND u."avatar" NOT LIKE 'data:%' AND u."avatar" NOT LIKE 'r2:%'
           THEN u."avatar" ELSE NULL END AS "authorAvatarUrl",
         FLOOR(EXTRACT(EPOCH FROM u."updatedAt"))::bigint::text AS "authorAvatarVersion",
         ${
           hasEngagement
             ? `(SELECT COUNT(*)::int FROM "news_likes" nl WHERE nl."postId" = n."id") AS "likesCount",
         (SELECT COUNT(*)::int FROM "news_comments" nc WHERE nc."postId" = n."id" AND nc."deletedAt" IS NULL) AS "commentsCount",
         EXISTS (
           SELECT 1 FROM "news_likes" nl
           WHERE nl."postId" = n."id" AND nl."userId" = $2::uuid
         ) AS "likedByMe"`
             : `0::int AS "likesCount",
         0::int AS "commentsCount",
         false AS "likedByMe"`
         }
       FROM "news" n
       LEFT JOIN "users" u ON u."id" = n."authorId"
       WHERE n."id" = $1
       LIMIT 1`,
      hasEngagement ? [id, auth.sub] : [id],
    );

    if (!row) {
      return notFound('الخبر غير موجود');
    }

    const imageMeta = mediaDescriptorFromMeta(
      { hasMedia: row.hasImage, externalUrl: row.imageUrl, version: row.imageVersion },
      `/api/news/${row.id}/image`,
    );
    const authorAvatarMeta = row.authorId
      ? mediaDescriptorFromMeta(
          { hasMedia: row.authorHasAvatar, externalUrl: row.authorAvatarUrl, version: row.authorAvatarVersion },
          `/api/users/${row.authorId}/avatar`,
        )
      : null;

    return jsonResponse({
      id: row.id,
      title: row.title,
      content: row.content,
      image: imageMeta.url,
      hasImage: imageMeta.hasMedia,
      imageVersion: imageMeta.version,
      isPinned: row.isPinned,
      videoUrl: row.videoUrl ?? null,
      videoProvider: row.videoProvider ?? null,
      videoId: row.videoId ?? null,
      videoThumbnail: row.videoThumbnail ?? null,
      authorName: row.authorName,
      authorRole: row.authorRole,
      authorId: row.authorId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      likesCount: Number(row.likesCount) || 0,
      commentsCount: Number(row.commentsCount) || 0,
      likedByMe: Boolean(row.likedByMe),
      author: row.authorId
        ? {
            id: row.authorId,
            name: row.authorUserName || row.authorName,
            role: row.authorUserRole || row.authorRole,
            avatar: authorAvatarMeta?.url ?? null,
            hasAvatar: authorAvatarMeta?.hasMedia ?? false,
          }
        : null,
    });
  } catch (error: unknown) {
    console.error('Get news item error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل جلب تفاصيل الخبر');
  }
}

async function PATCHHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return notFound('الخبر غير موجود');

    const access = await getAccessContext(auth);
    const scope = await checkNewsPostScope(access, id);
    const existing = scope.visible
      ? await queryOne<{
          id: string;
          authorId: string | null;
          title: string | null;
          content: string;
          image: string | null;
        }>(
          `SELECT "id", "authorId", "title", "content", "image" FROM "news" WHERE "id" = $1 LIMIT 1`,
          [id],
        )
      : null;
    if (!existing) {
      return notFound('الخبر غير موجود');
    }

    const canManage = canManageNewsPostService(access, scope.serviceId);
    const canEdit =
      existing.authorId === auth.sub ||
      (canManage &&
        (access.privileged ||
          access.permissions.includes('news.write') ||
          isServiceAdmin(access, scope.serviceId)));
    if (!canEdit) return forbidden('غير مسموح بتعديل هذا الخبر');

    const contentType = req.headers.get('content-type') || '';
    let hasTitle = false;
    let rawTitle: unknown;
    let hasContent = false;
    let rawContent: unknown;
    let hasPinned = false;
    let pinnedValue: unknown;
    let hasImage = false;
    let imageUrl: string | null = null;
    let hasVideo = false;
    let rawVideoUrl = '';
    let pendingImageFile: File | null = null;
    let removeImage = false;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      hasTitle = formData.has('title');
      rawTitle = formData.get('title');
      hasContent = formData.has('content');
      rawContent = formData.get('content');
      hasPinned = formData.has('isPinned');
      const rawPinned = formData.get('isPinned');
      if (hasPinned && rawPinned !== 'true' && rawPinned !== 'false') {
        return badRequest('قيمة تثبيت المنشور غير صالحة');
      }
      pinnedValue = rawPinned === 'true';

      const imageValue = formData.get('image');
      removeImage = formData.get('removeImage') === 'true';
      if (imageValue !== null && !(imageValue instanceof File)) {
        return badRequest('ملف الصورة غير صالح');
      }
      if (imageValue instanceof File && imageValue.size > 0) {
        pendingImageFile = imageValue;
      }

      hasVideo = formData.has('videoUrl') || formData.get('removeVideo') === 'true';
      const videoValue = formData.get('videoUrl');
      if (videoValue !== null && typeof videoValue !== 'string') {
        return badRequest('رابط الفيديو غير صالح');
      }
      rawVideoUrl = typeof videoValue === 'string' ? videoValue.trim() : '';
      if (formData.get('removeVideo') === 'true') rawVideoUrl = '';
    } else {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return badRequest('بيانات المنشور غير صالحة');
      }
      hasTitle = Object.prototype.hasOwnProperty.call(body, 'title');
      rawTitle = body.title;
      hasContent = Object.prototype.hasOwnProperty.call(body, 'content');
      rawContent = body.content;
      hasPinned = Object.prototype.hasOwnProperty.call(body, 'isPinned');
      pinnedValue = body.isPinned;
      if (hasPinned && typeof pinnedValue !== 'boolean') {
        return badRequest('قيمة تثبيت المنشور غير صالحة');
      }
      if (body.image !== undefined && body.image !== null) {
        return badRequest('ارفع الصورة كملف للتحقق من نوعها ومحتواها');
      }
      hasVideo = Object.prototype.hasOwnProperty.call(body, 'videoUrl');
      if (hasVideo && body.videoUrl !== null && typeof body.videoUrl !== 'string') {
        return badRequest('رابط الفيديو غير صالح');
      }
      rawVideoUrl = typeof body.videoUrl === 'string' ? body.videoUrl.trim() : '';
    }

    const text = validateNewsPostText({
      title: hasTitle ? rawTitle : existing.title,
      content: hasContent ? rawContent : existing.content,
    });
    if (hasTitle && rawTitle !== null && typeof rawTitle !== 'string') {
      return badRequest('عنوان المنشور غير صالح');
    }
    if (hasContent && typeof rawContent !== 'string') {
      return badRequest('نص المنشور غير صالح');
    }
    let video = null;
    if (hasVideo && rawVideoUrl) {
      video = validateVideoUrl(rawVideoUrl);
      if (!(await supportsNewsVideo())) {
        return jsonResponse(
          {
            code: 'NEWS_VIDEO_MIGRATION_REQUIRED',
            message: 'ميزة فيديو الأخبار تحتاج تحديث قاعدة بيانات الكنيسة (Migration 018) قبل استخدامها.',
          },
          503,
        );
      }
    } else if (hasVideo && !(await supportsNewsVideo())) {
      return jsonResponse(
        {
          code: 'NEWS_VIDEO_MIGRATION_REQUIRED',
          message: 'ميزة فيديو الأخبار تحتاج تحديث قاعدة بيانات الكنيسة (Migration 018) قبل استخدامها.',
        },
        503,
      );
    }

    // Upload only after every text/video/support validation has passed so a
    // rejected update never leaves an orphaned R2 object behind.
    let storedImage: StoredImageResult | null = null;
    if (pendingImageFile) {
      const limit = await rateLimitDurable(`news-image:${auth.sub}:${getRequestIp(req)}`, 30, 60 * 60);
      if (!limit.allowed) return rateLimitedResponse(limit.retryAfterSeconds);
      if (pendingImageFile.size > NEWS_MAX_IMAGE_BYTES) {
        throw new UploadValidationError('حجم الصورة يجب ألا يتجاوز 3 ميجابايت');
      }
      const { churchId } = requireTenantContext();
      storedImage = await storeImageForTenant({
        file: pendingImageFile,
        churchId,
        category: 'news',
        entityType: 'news',
        entityId: id,
        uploadedById: auth.sub,
        maxBytes: NEWS_MAX_IMAGE_BYTES,
      });
      imageUrl = storedImage.value;
      hasImage = true;
    } else if (removeImage) {
      hasImage = true;
      imageUrl = null;
    }

    const values = [
      hasTitle,
      text.title,
      hasContent,
      text.content,
      hasPinned,
      pinnedValue === true,
      hasImage,
      imageUrl,
      id,
    ];
    let updated: unknown;
    try {
      updated = hasVideo
        ? await queryOne(
            `UPDATE "news"
             SET "title" = CASE WHEN $1 THEN $2 ELSE "title" END,
                 "content" = CASE WHEN $3 THEN $4 ELSE "content" END,
                 "isPinned" = CASE WHEN $5 THEN $6 ELSE "isPinned" END,
                 "image" = CASE WHEN $7 THEN $8 ELSE "image" END,
                 "videoUrl" = $10,
                 "videoProvider" = $11,
                 "videoId" = $12,
                 "videoThumbnail" = $13,
                 "updatedAt" = now()
             WHERE "id" = $9
             RETURNING *`,
            [
              ...values.slice(0, 8),
              id,
              video?.url ?? null,
              video?.provider ?? null,
              video?.videoId ?? null,
              video?.thumbnailUrl ?? null,
            ],
          )
        : await queryOne(
            `UPDATE "news"
             SET "title" = CASE WHEN $1 THEN $2 ELSE "title" END,
                 "content" = CASE WHEN $3 THEN $4 ELSE "content" END,
                 "isPinned" = CASE WHEN $5 THEN $6 ELSE "isPinned" END,
                 "image" = CASE WHEN $7 THEN $8 ELSE "image" END,
                 "updatedAt" = now()
             WHERE "id" = $9
             RETURNING *`,
            values,
          );
    } catch (dbError) {
      if (storedImage) {
        // Remove only the object created for this failed update. Existing media
        // owned by the post is never touched on failure.
        await deleteReplacedMediaRef({
          churchId: requireTenantContext().churchId,
          previousRef: storedImage.value,
          nextRef: null,
        });
      }
      throw dbError;
    }

    if (!updated) {
      if (storedImage) {
        await deleteReplacedMediaRef({
          churchId: requireTenantContext().churchId,
          previousRef: storedImage.value,
          nextRef: null,
        });
      }
      return notFound('الخبر غير موجود');
    }

    // Only after the row update succeeded may the replaced object be removed.
    if (hasImage && existing.image && existing.image !== imageUrl) {
      await deleteReplacedMediaRef({
        churchId: requireTenantContext().churchId,
        previousRef: existing.image,
        nextRef: imageUrl,
      });
    }

    if (updated) {
      const updatedRow = updated as Record<string, unknown>;
      const imageMeta = toMediaDescriptor(
        typeof updatedRow.image === 'string' ? updatedRow.image : null,
        `/api/news/${id}/image`,
        updatedRow.updatedAt as Date | string | null | undefined,
      );
      return jsonResponse({
        ...updatedRow,
        image: imageMeta.url,
        hasImage: imageMeta.hasMedia,
        imageVersion: imageMeta.version,
      });
    }

    return jsonResponse(updated);
  } catch (error: unknown) {
    if (error instanceof UploadValidationError) return badRequest(error.message);
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    if (error instanceof NewsMediaError) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
    }
    console.error('Update news error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل تعديل الخبر');
  }
}

async function DELETEHandler(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await getAuthUser(req);
    if (!auth) return unauthorized();

    const { id } = await params;
    if (!UUID_PATTERN.test(id)) return notFound('الخبر غير موجود');
    const access = await getAccessContext(auth);
    const scope = await checkNewsPostScope(access, id);
    const existing = scope.visible
      ? await queryOne<{ id: string; authorId: string | null; image: string | null }>(
          `SELECT "id", "authorId", "image" FROM "news" WHERE "id" = $1 LIMIT 1`,
          [id],
        )
      : null;
    if (!existing) return notFound('الخبر غير موجود');

    const canManage = canManageNewsPostService(access, scope.serviceId);
    const canDelete =
      existing.authorId === auth.sub ||
      (canManage &&
        (access.privileged ||
          access.permissions.includes('news.write') ||
          isServiceAdmin(access, scope.serviceId)));
    if (!canDelete) return forbidden('غير مسموح بحذف هذا الخبر');

    await query(`DELETE FROM "news" WHERE "id" = $1`, [id]);
    if (existing.image) {
      await deleteReplacedMediaRef({
        churchId: requireTenantContext().churchId,
        previousRef: existing.image,
        nextRef: null,
      });
    }
    return jsonResponse({ message: 'تم حذف الخبر بنجاح' });
  } catch (error: unknown) {
    console.error('Delete news error:', error instanceof Error ? error.name : 'UnknownError');
    return serverError('فشل حذف الخبر');
  }
}

export const GET = withTenant(GETHandler);
export const PATCH = withTenant(PATCHHandler);
export const DELETE = withTenant(DELETEHandler);
