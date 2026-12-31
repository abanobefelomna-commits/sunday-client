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
import { mediaDescriptorFromMeta, toMediaDescriptor, UploadValidationError } from '@/src/server/upload';
import { getRequestIp, rateLimitedResponse } from '@/src/server/security';
import { rateLimitDurable } from '@/src/server/rate-limit';
import {
  deleteReplacedMediaRef,
  isMediaStorageError,
  recordMediaObject,
  storeImageForTenant,
  type StoredImageResult,
} from '@/src/server/media';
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
import { supportsNewsEngagement } from '@/src/server/news-engagement';
import { supportsNewsVideo } from '@/src/server/news-schema';
import {
  NEWS_SERVICE_JOIN,
  audienceServiceIds,
  loadNewsRecipientIds,
  publishableServices,
  resolveNewsAudience,
  resolveNewsPublishService,
  supportsNewsService,
  toServiceBadge,
} from '@/src/server/news-service';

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

    const hasVideo = await supportsNewsVideo();
    const hasEngagement = await supportsNewsEngagement();
    // The feed is one list for everybody; the server decides which services'
    // posts reach this account. A browser-supplied service/church is never used.
    const hasService = await supportsNewsService();
    const access = await getAccessContext(auth);
    const serviceIds = audienceServiceIds(await resolveNewsAudience(access));
    const params: unknown[] = hasEngagement
      ? [search, limit, offset, auth.sub]
      : [search, limit, offset];
    const serviceParam = hasService ? params.push(serviceIds) : 0;
    const rows = await query<{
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
      totalCount: number;
      serviceId?: string | null;
      serviceKey?: string | null;
      serviceName?: string | null;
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
         ${hasService ? 'ns."id" AS "serviceId", ns."key" AS "serviceKey", ns."name" AS "serviceName",' : ''}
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
           WHERE nl."postId" = n."id" AND nl."userId" = $4::uuid
         ) AS "likedByMe",`
             : `0::int AS "likesCount",
         0::int AS "commentsCount",
         false AS "likedByMe",`
         }
         COUNT(*) OVER()::int AS "totalCount"
       FROM "news" n
       LEFT JOIN "users" u ON u."id" = n."authorId"
       ${hasService ? NEWS_SERVICE_JOIN : ''}
       WHERE ($1::text IS NULL OR n."content" ILIKE '%' || $1 || '%' ESCAPE '\\' OR n."title" ILIKE '%' || $1 || '%' ESCAPE '\\')
         ${hasService ? `AND ($${serviceParam}::uuid[] IS NULL OR ns."id" = ANY($${serviceParam}::uuid[]))` : ''}
       ORDER BY n."createdAt" DESC, n."id" DESC
       LIMIT $2 OFFSET $3`,
      params,
    );

    const total = rows[0]?.totalCount ?? 0;

    const data = rows.map((r) => {
      const imageMeta = mediaDescriptorFromMeta(
        { hasMedia: r.hasImage, externalUrl: r.imageUrl, version: r.imageVersion },
        `/api/news/${r.id}/image`,
      );
      const authorAvatarMeta = r.authorId
        ? mediaDescriptorFromMeta(
            { hasMedia: r.authorHasAvatar, externalUrl: r.authorAvatarUrl, version: r.authorAvatarVersion },
            `/api/users/${r.authorId}/avatar`,
          )
        : null;
      return {
        id: r.id,
        title: r.title,
        content: r.content,
        image: imageMeta.url,
        hasImage: imageMeta.hasMedia,
        imageVersion: imageMeta.version,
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
        likesCount: Number(r.likesCount) || 0,
        commentsCount: Number(r.commentsCount) || 0,
        likedByMe: Boolean(r.likedByMe),
        // Source service of the post, shown as a small badge. Null on churches
        // that have not run migration 030 yet.
        service: toServiceBadge(r.serviceId, r.serviceKey, r.serviceName),
        author: r.authorId
          ? {
              id: r.authorId,
              name: r.authorUserName || r.authorName,
              role: r.authorUserRole || r.authorRole,
              avatar: authorAvatarMeta?.url ?? null,
              hasAvatar: authorAvatarMeta?.hasMedia ?? false,
            }
          : null,
      };
    });

    return jsonResponse({
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      publishableServices: hasService ? publishableServices(access) : [],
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
      access.privileged ||
      access.permissions?.includes('news.write') ||
      (access.adminServiceIds?.length ?? 0) > 0;
    if (!canWriteNews) {
      return forbidden('ليس لديك صلاحية لنشر الأخبار');
    }

    let rawContent: unknown = '';
    let rawTitle: unknown = null;
    let isPinned = false;
    let imageUrl: string | null = null;
    let rawVideoUrl = '';
    let rawServiceKey: unknown = null;
    let pendingImageFile: File | null = null;

    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      rawContent = formData.get('content') ?? '';
      rawTitle = formData.get('title');
      rawServiceKey = formData.get('serviceKey');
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
        pendingImageFile = fileValue;
      }
    } else {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return badRequest('بيانات المنشور غير صالحة');
      }
      rawContent = body.content ?? '';
      rawTitle = body.title ?? null;
      rawServiceKey = body.serviceKey ?? null;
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

    // The post belongs to exactly one service, validated on the server: the
    // client may only name it, and only a service the account may publish to.
    const hasService = await supportsNewsService();
    const publishService = await resolveNewsPublishService(access, req, rawServiceKey);
    if (!publishService.ok) {
      return publishService.status === 403
        ? forbidden(publishService.message)
        : badRequest(publishService.message);
    }
    const serviceId = publishService.serviceId;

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

    if (!content && !title && !pendingImageFile && !video) {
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

    // Media is stored only after every text/video/support validation has
    // passed, so a rejected post never leaves an orphaned R2 object behind.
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
        uploadedById: auth.sub,
        maxBytes: NEWS_MAX_IMAGE_BYTES,
      });
      imageUrl = storedImage.value;
    }

    let created: unknown;
    try {
      created = video
        ? await queryOne(
            `INSERT INTO "news" (
               "id", "title", "content", "image", "isPinned", "authorName", "authorRole",
               "authorId", "videoUrl", "videoProvider", "videoId", "videoThumbnail",
               "createdAt", "updatedAt"${hasService ? ', "serviceId"' : ''}
             )
             VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), now()${hasService ? ', $12' : ''})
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
              ...(hasService ? [serviceId] : []),
            ],
          )
        : await queryOne(
            `INSERT INTO "news" (
               "id", "title", "content", "image", "isPinned", "authorName", "authorRole", "authorId", "createdAt", "updatedAt"${hasService ? ', "serviceId"' : ''}
             )
             VALUES (uuid_generate_v4(), $1, $2, $3, $4, $5, $6, $7, now(), now()${hasService ? ', $8' : ''})
             RETURNING *`,
            [title, content, imageUrl, isPinned, authorName, authorRole, authorId, ...(hasService ? [serviceId] : [])],
          );
    } catch (dbError) {
      if (storedImage) {
        // Clean up only the object created for this failed insert; never touch
        // any previously stored user media.
        await deleteReplacedMediaRef({
          churchId: requireTenantContext().churchId,
          previousRef: storedImage.value,
          nextRef: null,
        });
      }
      throw dbError;
    }

    // A published announcement reaches the church's own members only. The
    // payload is a fixed generic text + internal link, so no announcement body,
    // child name or personal data leaves the app.
    const createdId = (created as { id?: string } | null)?.id;

    if (createdId && storedImage && storedImage.storageProvider === 'r2' && storedImage.storageKey) {
      // Associate metadata after the row exists so media_objects points at the
      // created post (ON CONFLICT updates entityType/entityId).
      await recordMediaObject({
        churchId: requireTenantContext().churchId,
        objectKey: storedImage.storageKey,
        category: 'news',
        entityType: 'news',
        entityId: createdId,
        originalFileName: storedImage.originalFileName,
        mimeType: storedImage.mimeType,
        sizeBytes: storedImage.bytes,
        width: storedImage.width,
        height: storedImage.height,
        sha256: storedImage.sha256,
        uploadedById: auth.sub,
      });
    } else if (!createdId && storedImage) {
      await deleteReplacedMediaRef({
        churchId: requireTenantContext().churchId,
        previousRef: storedImage.value,
        nextRef: null,
      });
    }
    const recipientIds = createdId && hasService
      ? await loadNewsRecipientIds(serviceId)
      : null;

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
          recipientIds,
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
            recipientIds,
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

    if (created && createdId) {
      const createdRow = created as Record<string, unknown>;
      const imageMeta = toMediaDescriptor(
        typeof createdRow.image === 'string' ? createdRow.image : null,
        `/api/news/${createdId}/image`,
        createdRow.updatedAt as Date | string | null | undefined,
      );
      return jsonResponse(
        {
          ...createdRow,
          image: imageMeta.url,
          hasImage: imageMeta.hasMedia,
          imageVersion: imageMeta.version,
        },
        201,
      );
    }

    return jsonResponse(created, 201);
  } catch (error: unknown) {
    if (error instanceof UploadValidationError) {
      return badRequest(error.message);
    }
    if (isMediaStorageError(error)) {
      return jsonResponse({ code: error.code, message: error.message }, error.status);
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
